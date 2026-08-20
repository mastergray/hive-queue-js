/**
 * 
 *  Shared Types used by HiveQueue 
 * 
 */

import type { HiveQueueTask } from "../interfaces/index.js";

// Used to denote a worker ID for something other than a woker:
export const HIVE_QUEUE_CALLER: unique symbol = Symbol("HIVE_QUEUE_CALLER");

// Used to denote a sender ID:
export type HiveQueueSenderID = string | typeof HIVE_QUEUE_CALLER;

// Defines shared mutalable state as any value but a function using a conditional type:
// NOTE: Function is denoted as "(...args: any[]) => any"
export type HiveQueueEnv<Env> = Env extends (...args: any[]) => any ? never : Env;

// Defines function that returns mutable shared state to a worker:
// NOTE: No default is needed because Env would be defined by the worker function declaration anyway:
export type HiveQueueGetEnvFunction<Env> = () => HiveQueueEnv<Env>

// Defines function that sets mutable shared state from a worker using a callback:
// NOTE: No default is needed because Env would be defined by the worker function declaration anyway:
export type HiveQueueSetEnvFunction<Env> = (nextEnv : (env : HiveQueueEnv<Env>) => HiveQueueEnv<Env>) => void

// Defines function that halt queue:
export type HiveQueueHaltingFunction = (value : any) => Promise<void>

// Defines function that is bound to a "worker ID" that's applied to tasks in queue: 
export type HiveQueueWorkerProps<Env = unknown> = {
    task: HiveQueueTask,                                // Task being operated on 
    send: (id: string, value: any) => Promise<void>,    // How a worker can send a task to another worker
    done: () => Promise<void>,                          // Called when a worker has completed operating on their given task
    halt: (value: any) => Promise<void>,                // Called whena worker need to stop the queue
    getEnv:HiveQueueGetEnvFunction<Env>,                // Returns mutable state between workers
    setEnv:HiveQueueSetEnvFunction<Env>                 // Updates mutable state between workers
}

// Defines function that is bound to a "worker ID" that's applied to tasks in queue: 
export type HiveQueueWorkerFunction<Env = unknown> = (props : HiveQueueWorkerProps<Env>) => Promise<void>
