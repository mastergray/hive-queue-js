/**
 * 
 *  Shared Types used by HiveQueue 
 * 
 */

import { HiveQueueTask } from "../interfaces/index.js";

// Used to denote a worker ID for something other than a woker:
export const HIVE_QUEUE_CALLER: unique symbol = Symbol("HIVE_QUEUE_CALLER");

// Used to denote a sender ID:
export type HiveQueueSenderID = string | typeof HIVE_QUEUE_CALLER;

// Defines function that is bound to a "worker ID" that's applied to tasks in queue: 
export type HiveQueueWorkerFunction = (props : {
    task: HiveQueueTask,                                // Task being operated on 
    send: (id: string, value: any) => Promise<void>,    // How a worker can send a task to another worker
    done: () => Promise<void>,                          // Called when a worker has completed operating on their given task
    halt: (value: any) => Promise<void>,                // Called whena worker need to stop the queue
    env:any                                             // Mutable shared state between workers
}) => Promise<void>

// Defines function that halt queue:
export type HiveQueueHaltingFunction = (value : any) => Promise<void>