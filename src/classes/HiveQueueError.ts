export type HiveQueueErrorCategory = "registration" | "routing" | "lifecycle" | "configuration" | "internal";
export type HiveQueueErrorCode = typeof HiveQueueError.Code[keyof typeof HiveQueueError.Code];
export type HiveQueueErrorLogFormatter = (
    message: string,
    code: HiveQueueErrorCode,
    category: HiveQueueErrorCategory
) => string;

// Defines error class for HiveQueue:
export class HiveQueueError extends Error {

    /* Statc Methods */
    static readonly Code = {
        WORKER_ALREADY_BOUND: 1000,
        UNKNOWN_SENDER: 2000,
        UNKNOWN_RECEIVER: 2001,
        SEND_AFTER_DONE: 3000,
        DONE_AFTER_DONE: 3001,
        HALT_AFTER_DONE: 3002,
        SET_ENV_AFTER_DONE: 3003,
        GET_ENV_AFTER_DONE: 3004,
        INVALID_ENV: 4000,
        HALT_HANDLER_FAILED: 4001,
        INVALID_CONCURRENCY: 4002,
        INVALID_TASK: 5000
    } as const;

    /* Instance Methods */
    readonly code: HiveQueueErrorCode;
    readonly category: HiveQueueErrorCategory;

    // CONSTRUCTOR \\
    constructor(code: HiveQueueErrorCode, category: HiveQueueErrorCategory, message: string, options?: ErrorOptions) {
        super(message, options);
        this.name = "HiveQueueError";
        this.code = code;
        this.category = category;
        Object.setPrototypeOf(this, new.target.prototype);
    }

    /**
     * 
     *  Instance Methods 
     * 
     */


    log(formatter?: HiveQueueErrorLogFormatter): void {
        console.error(formatter === undefined
            ? `[${this.category}:${this.code}] ${this.message}`
            : formatter(this.message, this.code, this.category)
        );
    }

    /**
     * 
     *  Static Methods 
     * 
     */

    static is(value: unknown): value is HiveQueueError {
        return value instanceof HiveQueueError;
    }

    static WORKER_ALREADY_BOUND(id: string): HiveQueueError {
        return new HiveQueueError(
            HiveQueueError.Code.WORKER_ALREADY_BOUND,
            "registration",
            `Given Worker ID "${id}" Is Already Bound To A Worker Function!`
        );
    }

    static UNKNOWN_SENDER(id: string): HiveQueueError {
        return new HiveQueueError(
            HiveQueueError.Code.UNKNOWN_SENDER,
            "routing",
            `No worker ID "${id}" To Send From!`
        );
    }

    static UNKNOWN_RECEIVER(id: string): HiveQueueError {
        return new HiveQueueError(
            HiveQueueError.Code.UNKNOWN_RECEIVER,
            "routing",
            `No worker ID "${id}" To Send To!`
        );
    }

    static SEND_AFTER_DONE(): HiveQueueError {
        return new HiveQueueError(
            HiveQueueError.Code.SEND_AFTER_DONE,
            "lifecycle",
            "Cannot Send After Task Is Completed!"
        );
    }

    static DONE_AFTER_DONE(): HiveQueueError {
        return new HiveQueueError(
            HiveQueueError.Code.DONE_AFTER_DONE,
            "lifecycle",
            "Cannot Complete Task More Than Once!"
        );
    }

    static HALT_AFTER_DONE(): HiveQueueError {
        return new HiveQueueError(
            HiveQueueError.Code.HALT_AFTER_DONE,
            "lifecycle",
            "Cannot Halt After Task Is Completed!"
        );
    }

    static SET_ENV_AFTER_DONE(): HiveQueueError {
        return new HiveQueueError(
            HiveQueueError.Code.SET_ENV_AFTER_DONE,
            "lifecycle",
            "Cannot Set Env After Task Is Completed!"
        );
    }

    static GET_ENV_AFTER_DONE(): HiveQueueError {
        return new HiveQueueError(
            HiveQueueError.Code.GET_ENV_AFTER_DONE,
            "lifecycle",
            "Cannot Get Env After Task Is Completed!"
        );
    }

    static INVALID_ENV(): HiveQueueError {
        return new HiveQueueError(
            HiveQueueError.Code.INVALID_ENV,
            "configuration",
            "HiveQueueEnv Cannot Be A Function!"
        );
    }

    static HALT_HANDLER_FAILED(cause?: unknown): HiveQueueError {
        return new HiveQueueError(
            HiveQueueError.Code.HALT_HANDLER_FAILED,
            "configuration",
            "Halt Handler Failed!",
            { cause }
        );
    }

    static INVALID_CONCURRENCY(): HiveQueueError {
        return new HiveQueueError(
            HiveQueueError.Code.INVALID_CONCURRENCY,
            "configuration",
            "Concurrency Must Be A Positive Integer And Cannot Exceed 1 Unless Concurrency Is Enabled!"
        );
    }

    static INVALID_TASK(): HiveQueueError {
        return new HiveQueueError(
            HiveQueueError.Code.INVALID_TASK,
            "internal",
            "Cannot Process Undefined Task!"
        );
    }

}
