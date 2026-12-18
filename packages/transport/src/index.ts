/**
 * SOT: transport-barrel, transport-index
 * WHAT   One import path for the bus: the connection, the streams, the four verbs, and the
 *        shutdown sequence that stops them.
 * WHY    Swapping NATS for something else should touch this package and nothing above it.
 * HOW    Nothing outside this package builds a subject or opens a connection by hand.
 * WHERE  @foodos/core, services/<name>/src/index.ts, scripts
 */
export * from "./connection";
export * from "./flow";
export * from "./lifecycle";
export * from "./notice";
export * from "./request";
export * from "./serve";
export * from "./streams";
