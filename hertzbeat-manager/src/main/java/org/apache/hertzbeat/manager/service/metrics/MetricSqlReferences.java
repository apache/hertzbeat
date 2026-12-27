/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.manager.service.metrics;

import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import net.sf.jsqlparser.JSQLParserException;
import net.sf.jsqlparser.expression.Expression;
import net.sf.jsqlparser.expression.StringValue;
import net.sf.jsqlparser.expression.operators.conditional.AndExpression;
import net.sf.jsqlparser.expression.operators.conditional.OrExpression;
import net.sf.jsqlparser.expression.operators.relational.EqualsTo;
import net.sf.jsqlparser.expression.operators.relational.ParenthesedExpressionList;
import net.sf.jsqlparser.parser.CCJSqlParserUtil;
import net.sf.jsqlparser.schema.Column;
import net.sf.jsqlparser.schema.Table;
import net.sf.jsqlparser.statement.select.FromItem;
import net.sf.jsqlparser.statement.select.ParenthesedSelect;
import net.sf.jsqlparser.statement.select.PlainSelect;
import net.sf.jsqlparser.statement.select.Select;
import net.sf.jsqlparser.statement.select.SetOperationList;
import net.sf.jsqlparser.util.TablesNamesFinder;
import org.apache.hertzbeat.manager.service.metrics.MetricAlertReferences.Match;

/** Recognizes the physical relation in stored SQL, keeping ambiguous workspace predicates explicit. */
final class MetricSqlReferences {
    private static final String WORKSPACE = "hertzbeat_workspace_id";

    private MetricSqlReferences() {
    }

    static Match match(String script, String workspace, String metric, String database) {
        try {
            var statement = CCJSqlParserUtil.parse(script);
            if (!(statement instanceof Select)) {
                return Match.UNKNOWN;
            }
            var tables = new TablesNamesFinder<Void>().getTables(statement);
            if (tables.stream().noneMatch(table -> sameTable(table, metric, database))) {
                return Match.NO;
            }
            if (statement instanceof PlainSelect select && select.getFromItem() instanceof Table table
                    && sameTable(table.getFullyQualifiedName(), metric, database) && select.getJoins() == null
                    && select.getWithItemsList() == null) {
                return allowsWorkspace(select.getWhere(), workspace);
            }
            return script.toLowerCase(Locale.ROOT).contains(WORKSPACE) ? Match.UNKNOWN : Match.YES;
        } catch (JSQLParserException | UnsupportedOperationException unrecognized) {
            return Match.UNKNOWN;
        }
    }

    /** Count a relation only where its own predicate is bounded to the saved owner. */
    static Set<String> ownedMetrics(String script, String workspace, String database) {
        Set<String> metrics = new LinkedHashSet<>();
        try {
            if (CCJSqlParserUtil.parse(script) instanceof Select select) {
                collect(select, workspace, database, metrics);
            }
        } catch (JSQLParserException unsupported) {
            // Some native SQL has no equivalent JSqlParser representation.
        }
        return metrics;
    }

    private static void collect(Select select, String workspace, String database, Set<String> metrics) {
        if (select.getWithItemsList() != null && !select.getWithItemsList().isEmpty()) {
            return;
        }
        if (select instanceof ParenthesedSelect group) {
            collect(group.getSelect(), workspace, database, metrics);
        } else if (select instanceof SetOperationList set) {
            set.getSelects().forEach(branch -> collect(branch, workspace, database, metrics));
        } else if (select instanceof PlainSelect block && block.getSelectItems().stream()
                .noneMatch(item -> item.getAlias() != null && WORKSPACE.equals(identifier(item.getAlias().getName())))) {
            boolean joined = block.getJoins() != null && !block.getJoins().isEmpty();
            collectRelation(block.getFromItem(), block.getWhere(), joined, workspace, database, metrics);
            if (joined) {
                block.getJoins().forEach(join -> collectRelation(join.getRightItem(), block.getWhere(), true, workspace, database, metrics));
            }
        }
    }

    private static void collectRelation(FromItem from, Expression where, boolean joined, String workspace, String database, Set<String> metrics) {
        if (from instanceof ParenthesedSelect nested) {
            collect(nested, workspace, database, metrics);
        } else if (from instanceof Table table && (table.getAlias() == null || table.getAlias().getAliasColumns() == null)) {
            String qualifier = identifier(table.getAlias() == null ? table.getName() : table.getAlias().getName());
            if (sameTable(table.getFullyQualifiedName(), unquote(table.getName()), database)
                    && requiresOwner(where, workspace, qualifier, joined)) {
                metrics.add(identifier(table.getName()));
            }
        }
    }

    private static String identifier(String name) {
        String unquoted = unquote(name);
        return name.equals(unquoted) ? name.toLowerCase(Locale.ROOT) : unquoted;
    }

    private static boolean requiresOwner(Expression where, String workspace, String qualifier, boolean joined) {
        if (where instanceof ParenthesedExpressionList<?> group && group.size() == 1) {
            return requiresOwner(group.getFirst(), workspace, qualifier, joined);
        }
        if (where instanceof AndExpression and) {
            return requiresOwner(and.getLeftExpression(), workspace, qualifier, joined) || requiresOwner(and.getRightExpression(), workspace, qualifier, joined);
        }
        if (where instanceof OrExpression or) {
            return requiresOwner(or.getLeftExpression(), workspace, qualifier, joined) && requiresOwner(or.getRightExpression(), workspace, qualifier, joined);
        }
        if (!(where instanceof EqualsTo eq) || !ownerEquality(eq).filter(workspace::equals).isPresent()) {
            return false;
        }
        var column = eq.getLeftExpression() instanceof Column left ? left : (Column) eq.getRightExpression();
        Table owner = column.getTable();
        return owner == null ? !joined : qualifier.equals(identifier(owner.getFullyQualifiedName()));
    }

    private static Optional<String> ownerEquality(EqualsTo eq) {
        var column = eq.getLeftExpression() instanceof Column ? eq.getLeftExpression() : eq.getRightExpression();
        var value = column == eq.getLeftExpression() ? eq.getRightExpression() : eq.getLeftExpression();
        return column instanceof Column field && WORKSPACE.equals(identifier(field.getColumnName()))
                && value instanceof StringValue text ? Optional.of(text.getNotExcapedValue()) : Optional.empty();
    }

    private static Match allowsWorkspace(Expression where, String workspace) {
        if (where == null || !where.toString().toLowerCase(Locale.ROOT).contains(WORKSPACE)) {
            return Match.YES;
        }
        if (where instanceof ParenthesedExpressionList<?> group && group.size() == 1) {
            return allowsWorkspace(group.getFirst(), workspace);
        }
        if (where instanceof AndExpression and) {
            var left = allowsWorkspace(and.getLeftExpression(), workspace);
            var right = allowsWorkspace(and.getRightExpression(), workspace);
            return left == Match.NO || right == Match.NO ? Match.NO : left == right ? left : Match.UNKNOWN;
        }
        if (where instanceof OrExpression or) {
            var left = allowsWorkspace(or.getLeftExpression(), workspace);
            var right = allowsWorkspace(or.getRightExpression(), workspace);
            return left == Match.YES || right == Match.YES ? Match.YES : left == right ? left : Match.UNKNOWN;
        }
        if (where instanceof EqualsTo eq) {
            return ownerEquality(eq).map(value -> workspace.equals(value) ? Match.YES : Match.NO).orElse(Match.UNKNOWN);
        }
        return Match.UNKNOWN;
    }

    private static boolean sameTable(String qualified, String metric, String database) {
        var parts = Arrays.stream(qualified.split("\\.")).map(MetricSqlReferences::unquote).toList();
        return metric.equals(parts.getLast()) && switch (parts.size()) {
            case 1 -> true;
            case 2 -> parts.getFirst().equals(database);
            case 3 -> "greptime".equals(parts.getFirst()) && parts.get(1).equals(database);
            default -> false;
        };
    }

    private static String unquote(String name) {
        return name.length() >= 2 && (name.startsWith("\"") && name.endsWith("\"") || name.startsWith("`") && name.endsWith("`"))
                ? name.substring(1, name.length() - 1) : name;
    }
}
