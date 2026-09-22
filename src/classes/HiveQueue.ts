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
    haltFn: HiveQueueHaltingFunction;                      // Function that's called when queue is halted
    concurrent: boolean;                                   // Determines if tasks are dispatched on arrival with multiple tasks in flight
    concurrency: number;                                   // Maximum number of tasks in flight at once
    inFlight: number;                                      // Number of dispatched tasks that have not completed
    pumpScheduled: boolean;                                // Determines if a dispatch pass is already pending

    // CONSTRUCTOR \\
    constructor( config : HiveQueueConfig<Env> = {})  {

        // Ensure shared mutable state is not a function:
        if (typeof(config.env) === "function") {
             throw HiveQueueError.INVALID_ENV();
        }

        // Ensure concurrency is a positive integer:
        const concurrency = config.concurrency ?? 1;
        if (typeof(concurrency) !== "number" || !Number.isInteger(concurrency) || concurrency < 1) {
            throw HiveQueueError.INVALID_CONCURRENCY();
        }

        // Ensure concurrency does not exceed 1 unless concurrent processing is enabled:
        const concurrent = config.concurrent ?? false;
        if (!concurrent && concurrency > 1) {
            throw HiveQueueError.INVALID_CONCURRENCY();
        }

        // Set instance variables or initializes there defaults:
        this.workers = config.workers ?? new Map();
        this.tasks = config.tasks ?? [];
        this.env = (config.env ?? {}) as HiveQueueEnv<Env>;
        this.isActive = config.isActive ?? false;
        this.haltFn = config.onHalt ?? HiveQueue.defaultHaltingFunction;
        this.concurrent = concurrent;
        this.concurrency = concurrency;
        this.inFlight = 0;
        this.pumpScheduled = false;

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

        // Wake queue on arrival when concurrent processing is enabled:
        if (this.isActive) {
            this.pump();
        }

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

    // Requests a deferred dispatch pass when concurrent processing is enabled:
    // NOTE: Requests coalesce so at most one pass is pending at a time:
    protected pump() : void {

        // Only pump when concurrent processing is enabled:
        if (!this.concurrent) {
            return;
        }

        // Only schedule one pass at a time:
        if (this.pumpScheduled) {
            return;
        }

        // Defer dispatch pass so it never runs on the requester's stack:
        this.pumpScheduled = true;
        setTimeout(() => {

            // Clear flag first so sends made during this pass schedule a fresh one:
            this.pumpScheduled = false;

            // Dispatch tasks in FIFO order while active, tasks remain, and slots are free:
            while (this.isActive && this.tasks.length > 0 && this.inFlight < this.concurrency) {
                void this.nextTask();
            }

        }, 1);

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

                    // Marks task complete and releases its in-flight slot:
                    const complete = () => {
                        isDone = true;
                        this.inFlight = Math.max(0, this.inFlight - 1);
                    };

                    // Count task as in flight:
                    this.inFlight++;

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

                        // Completes task and continues queue:
                        done: async () => {
                            // Process next task is task hasn't finsihed already:
                            if (isDone) {
                                throw HiveQueueError.DONE_AFTER_DONE();
                            }
                            complete();
                            if (this.concurrent) {
                                this.pump();
                            } else {
                                setTimeout(async () => {
                                    await this.nextTask();
                                }, 1);
                            }
                        },

                        // Stop processing tasks:
                        halt:async (value : any) => {
                            // Only run halt if task hasn't finished yet:
                            if (isDone) {
                                throw HiveQueueError.HALT_AFTER_DONE();
                            }
                            complete();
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
                            const result =  nextEnv(this.env);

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

            // New run starts with a clean in-flight count:
            this.inFlight = 0;

            try {
                this.send({to, data});
            } catch (err) {
                await this.halt(err);
                return;
            }

            // Concurrent processing is driven by the pump requested in send:
            if (this.concurrent) {
                this.pump();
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
