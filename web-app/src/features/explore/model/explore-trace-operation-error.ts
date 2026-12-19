/* Licensed to the Apache Software Foundation (ASF) under the Apache License, Version 2.0. */
import { ExploreSignalContractError } from './explore-signal-contract';
export class TraceOperationIncompatibleError extends ExploreSignalContractError {
  constructor() {
    super('Backend does not support the required physical operation contract');
  }
}
