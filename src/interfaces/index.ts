// Support Types:
import { 
    HiveQueueSenderID,           // Ensures "from" task ID is either a STRING of SYMBOL
    HiveQueueWorkerFunction,     // Specifies function that can be bound to a worker ID
    HiveQueueHaltingFunction,    // Specifies function to call whenever queue is stopped
    HiveQueueEnv                 // Defines shared mutable state between workers
} from "../types/index.js";

//  Defines the config supported by an instance of HiveQueue:
export interface HiveQueueConfig<Env = unknown> {
    workers?:Map<string, HiveQueueWorkerFunction<Env>>,  // Stores what worker ID is bound to what worker function
    tasks?:HiveQueueTask[],                              // Tasks to initialize queue qith
    env?:HiveQueueEnv<Env>;                              // Mutatable state shared between workers
    isActive?:boolean,                                   // Determines if queue is processing tasks or not
    onHalt?:HiveQueueHaltingFunction,                    // Function that's called when queue is halted
    concurrent?:boolean,                                 // Enables concurrent processing (dispatch on arrival, multiple tasks in flight)
    concurrency?:number                                  // Maximum number of tasks in flight at once (positive integer, defaults to 1)
}

// Defines the structure of a task that can be operated on by a worker:
export interface HiveQueueTask {
    from: HiveQueueSenderID,   // Worker ID sending the task
    to: string,                // Worker ID recieving the task
    data: any                  // Value being sent 
  }