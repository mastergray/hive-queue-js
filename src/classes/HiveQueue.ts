// Dependencies:
import {  HIVE_QUEUE_CALLER, HiveQueueSenderID, HiveQueueWorkerFunction, HiveQueueHaltingFunction, HiveQueueEnv} from "../types/index.js";
import { HiveQueueConfig, HiveQueueTask} from "../interfaces/index.js";
import { HiveQueueError } from "./HiveQueueError.js";

// Implements Asynchonous Queue For Delegating Tasks to Functions Bound to A Unique "Worker ID":
export class HiveQueue<Env = unknown> {

    /* Instance Properties */
    workers : Map<string, HiveQueueWorkerFunction<Env>>;   // Stores what worker ID is bound to what worker function
    tasks : HiveQueueTask[];                               // Queues tasks to be delegated to workers by ID
    env: HiveQueueEnv<Env>;                                // Mutable shared data betweek workers
    isActive: boolean;                                     // Determines if queue is procesing tasks or not        
    haltFn: HiveQueueHaltingFunction                       // Function that's called when queue is halted

    // CONSTRUCTOR \\
    constructor( config : HiveQueueConfig<Env> = {})  {

        // Ensure shared mutable state is not a function:
        if (typeof(config.env) === "function") {
             throw HiveQueueError.INVALID_ENV();
        }

        // Set instance variables or initializes there defaults:
        this.workers = config.workers ?? new Map();
        this.tasks = config.tasks ?? [];
        this.env = (config.env ?? {}) as HiveQueueEnv<Env>;
        this.isActive = config.isActive ?? false;
        this.haltFn = config.onHalt ?? HiveQueue.defaultHaltingFunction;

    }

    /**
     * 
     *  Instance Methods 
     * 
     */

    // Binds a "worker ID" to it's function that's applied to a task:
    worker(id: string, fn: HiveQueueWorkerFunction<Env>) : this {
        if (this.workers.has(id)) {
            throw HiveQueueError.WORKER_ALREADY_BOUND(id);
        }
        this.workers.set(id, fn);
        return this;
    }

    // Sends task to worker by ID:
    // NOTE: If no "from" is given then we assume the task is being sent direcrtly by the caller and not a worker:
    send({from = HIVE_QUEUE_CALLER, to, data} : {from?: HiveQueueSenderID, to: string, data: any}) : this {
        
        // Ensure "from" ID is for a registered worker if set:
        if (typeof from === "string" && !this.workers.has(from)) {
            throw HiveQueueError.UNKNOWN_SENDER(from);
        }

        // Ensure "to" ID is for a registered worker:
        if (!this.workers.has(to)) {
            throw HiveQueueError.UNKNOWN_RECEIVER(to);
        }

        // Add task to queue: 
        this.tasks.push({from, to, data});
        return this;
    }

    // Sets halting function for queue:
    onHalt(fn : HiveQueueHaltingFunction) : this {
        this.haltFn = fn;
        return this;
    }

    // Stops queue and calls halting function:
    async halt(value : any) : Promise<void> {
        
        try {

            // Only stop if queue if it's already running:
            if (this.isActive) {
                this.isActive = false;
                await this.haltFn(value);
            }

        } catch (err) {
         
            // Let's caller know that handler failed for some reason:
            throw HiveQueueError.HALT_HANDLER_FAILED(err);
        
        }

    }

    // Processes next task in queue:
    async nextTask() : Promise<void> {
        
        try {

            // Only run if queue is active:
            if (this.isActive) {

                // Check if there are tasks to process:
                if (this.tasks.length > 0) {

                    // Get task from queue:
                    const task = this.tasks.shift();
                    if (task === undefined) {
                        throw HiveQueueError.INVALID_TASK();
                    }

                    // Get worker from registry for that task:
                    const worker = this.workers.get(task.to);
                    if (worker === undefined) {
                        throw HiveQueueError.UNKNOWN_RECEIVER(task.to);
                    }

                    // Determines if task has been completed to guard against addtional calls:                    
                    let isDone = false;
                    
                    // Process task with that worker:
                    await worker({

                        // Reference to task this worker is operating on:
                        task,

                        // How worker can delegate tasks to other registered workers:
                        send:async (id : string, value: any) => {
                            try {
                                // Only send messages if task hasn't finished yet:
                                if (isDone) {
                                    throw HiveQueueError.SEND_AFTER_DONE();
                                }
                                this.send({
                                    from:task.to,
                                    to:id,
                                    data:value
                                });
                            } catch (err) {
                                await this.halt(err);
                            }
                        },

                        // Processes next task in queue:
                        done: async () => {
                            // Process next task is task hasn't finsihed already:
                            if (isDone) {
                                throw HiveQueueError.DONE_AFTER_DONE();
                            }
                            isDone = true;
                            setTimeout(async () => {
                                await this.nextTask();
                            }, 1);
                        },
    
                        // Stop processing tasks:
                        halt:async (value : any) => {
                            // Only run halt if task hasn't finished yet:
                            if (isDone) {
                                throw HiveQueueError.HALT_AFTER_DONE();
                            }
                            isDone = true;
                            await this.halt(value);
                        },
                        
                        // Returns shared mutable state to worker:
                        getEnv: () => {         
                            // Only return state if task hasn't finished yet:
                            if (isDone) {
                                throw HiveQueueError.GET_ENV_AFTER_DONE();
                            }
                            return this.env;
                        },

                        // Updates shared mutable state from this work:
                        setEnv:( nextEnv : (env : HiveQueueEnv<Env>) => HiveQueueEnv<Env> ) => {
                            
                            // Only mutate state if task hasn't finished yet:
                            if (isDone) {
                                throw HiveQueueError.SET_ENV_AFTER_DONE();
                            }

                            // Apply callback to env:
                            const result =  nextEnv(this.env);;
                            
                            // Ensure env is not a function:
                            if (typeof(result) === "function") {
                                 throw HiveQueueError.INVALID_ENV();
                            } 
                            
                            // Update env:
                            this.env = result;

                        }
                    
                    })

                }

            }

        } catch (err) {

            // Any thrown error with casue queue to stop:
            await this.halt(err);

        }

    }

    // Start processing tasks with queue:
    async start({to, data} : {to : string, data : any}) : Promise<void> {
        // Only start queue if it's not already running:
        if (!this.isActive) {
            this.isActive = true;

            try {
                this.send({to, data});
            } catch (err) {
                await this.halt(err);
                return;
            }

            return await this.nextTask();
        }
    }

    /**
     * 
     *  Static Methods 
     * 
     */

    // Static Factory Method \\
    static init<Env = unknown>( config : HiveQueueConfig<Env> = {}) {
        return new HiveQueue<Env>(config);
    }

    // Halting Function that's used when no other halting function is defined:
    static async defaultHaltingFunction(value : any) {
        console.log(value);
    }
        
}
