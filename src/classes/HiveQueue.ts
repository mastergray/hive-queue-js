// Dependencies:
import {  HIVE_QUEUE_CALLER, HiveQueueSenderID, HiveQueueWorkerFunction, HiveQueueHaltingFunction, HiveQueueEnv} from "../types/index.js";
import { HiveQueueConfig, HiveQueueTask} from "../interfaces/index.js";

// Implements Asynchonous Queue For Delegating Tasks to Functions Bound to A Unique "Worker ID":
export class HiveQueue<Env = unknown> {

    /* Instance Properties */
    workers : Map<string, HiveQueueWorkerFunction<Env>>;   // Stores what worker ID is bound to what worker function
    tasks : HiveQueueTask[];                               // Queues tasks to be delegated to workers by ID
    env: HiveQueueEnv<Env>;                                // Mutable shared data betweek workers
    isActive: boolean;                                     // Determines if queue is procesing tasks or not        
    haltFn: HiveQueueHaltingFunction                       // Function that's called when queue is halted

    // CONSTRUCTOR \\
    constructor( config : HiveQueueConfig<Env>)  {

        // Ensure shared mutable state is not a function:
        if (typeof(config.env) === "function") {
             throw new Error("HiveQueueEnv Cannot Be A Function!");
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
            throw new Error(`Given Worker ID "${id}" Is Already Bound To A Worker Function!`);
        }
        this.workers.set(id, fn);
        return this;
    }

    // Sends task to worker by ID:
    // NOTE: If no "from" is given then we assume the task is being sent direcrtly by the caller and not a worker:
    send({from = HIVE_QUEUE_CALLER, to, data} : {from?: HiveQueueSenderID, to: string, data: any}) : this {
        
        // Ensure "from" ID is for a registered worker if set:
        if (typeof from === "string" && !this.workers.has(from)) {
            throw new Error(`No worker ID "${from}" To Send From!`)
        }

        // Ensure "to" ID is for a registered worker:
        if (!this.workers.has(to)) {
            throw new Error(`No worker ID "${to}" To Send To!`)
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
        this.isActive = false;
        await this.haltFn(value);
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
                        throw new Error("Cannont Process UNDEFIEND Task!")
                    }

                    // Get worker from registry for that task:
                    const worker = this.workers.get(task.to);
                    if (worker === undefined) {
                        throw new Error("Cannont Process Task With An Undefined Worker!")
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
                                    throw new Error("Cannot Send After Task Is Completed");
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
                                throw new Error("Cannot Complete Task More Than Once!");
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
                                throw new Error("Cannot Halt After Task Is Completed!");
                            }
                            isDone = true;
                            await this.halt(value);
                        },
                        
                        // Returns shared mutable state to worker:
                        getEnv: () => this.env,

                        // Updates shared mutable state from this work:
                        setEnv:( nextEnv : (env : HiveQueueEnv<Env>) => HiveQueueEnv<Env> ) => {
                            // Only mutate state if task hasn't finished yet:
                            if (isDone) {
                                throw new Error("Cannot Set Env After Task Is Completed!");
                            }
                            this.env = nextEnv(this.env);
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
        this.isActive = true;
        this.send({to, data});
        return await this.nextTask();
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