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

import java.util.ArrayList;
import java.util.List;
import org.antlr.v4.runtime.BailErrorStrategy;
import org.antlr.v4.runtime.CharStreams;
import org.antlr.v4.runtime.CommonTokenStream;
import org.antlr.v4.runtime.ParserRuleContext;
import org.antlr.v4.runtime.misc.Interval;
import org.apache.hertzbeat.alert.expr.AlertExpressionBaseVisitor;
import org.apache.hertzbeat.alert.expr.AlertExpressionLexer;
import org.apache.hertzbeat.alert.expr.AlertExpressionParser;

/** Extracts the same native scripts supplied to the executor by AlertExpressionEvalVisitor. */
final class MetricRuleQueries extends AlertExpressionBaseVisitor<Void> {
    private final List<String> scripts = new ArrayList<>();

    static List<String> read(String expression) {
        var lexer = new AlertExpressionLexer(CharStreams.fromString(expression));
        lexer.removeErrorListeners();
        var parser = new AlertExpressionParser(new CommonTokenStream(lexer));
        parser.removeErrorListeners();
        parser.setErrorHandler(new BailErrorStrategy());
        var visitor = new MetricRuleQueries();
        visitor.visit(parser.expression());
        return visitor.scripts;
    }

    @Override
    public Void visitPromqlCallExpr(AlertExpressionParser.PromqlCallExprContext ctx) {
        return addLiteral(ctx.string().getText());
    }

    @Override
    public Void visitSqlCallExpr(AlertExpressionParser.SqlCallExprContext ctx) {
        return addLiteral(ctx.string().getText());
    }

    @Override
    public Void visitPromqlExpr(AlertExpressionParser.PromqlExprContext ctx) {
        return addSource(ctx.promql());
    }

    @Override
    public Void visitSqlExpr(AlertExpressionParser.SqlExprContext ctx) {
        return addSource(ctx.selectSql());
    }

    private Void addLiteral(String text) {
        scripts.add(text.substring(1, text.length() - 1));
        return null;
    }

    private Void addSource(ParserRuleContext node) {
        scripts.add(node.start.getInputStream().getText(Interval.of(node.start.getStartIndex(), node.stop.getStopIndex())));
        return null;
    }
}
