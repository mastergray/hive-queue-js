import { HiveQueueSenderID, HiveQueueWorkerFunction, HiveQueueHaltingFunction } from "../types/index.js";

//  Defines the config supported by an instance of HiveQueue:
export interface HiveQueueConfig {
    workers?:Map<string, HiveQueueWorkerFunction>,  // Stores what worker ID is bound to what worker function
    tasks?:HiveQueueTask[],                         // Tasks to initialize queue qith
    env?:object;                                    // Mutatable state shared between workers
    isActive?:boolean,                              // Determines if queue is processing tasks or not
    onHalt?:HiveQueueHaltingFunction                // Function that's called when queue is halted
}

// Defines the structure of a task that can be operated on by a worker:
export interface HiveQueueTask {
    from: HiveQueueSenderID,   // Worker ID sending the task
    to: string,                // Worker ID recieving the task
    data: any                  // Value being sent 
  }