import { HiveQueue } from "./classes/HiveQueue.js";
import { HiveQueueError } from "./classes/HiveQueueError.js";

export {
    HiveQueue,
    HiveQueueError
}

export type {
    HiveQueueConfig,
    HiveQueueTask
} from "./interfaces/index.js";

export type {
    HiveQueueEnv,
    HiveQueueGetEnvFunction,
    HiveQueueHaltingFunction,
    HiveQueueSenderID,
    HiveQueueSetEnvFunction,
    HiveQueueWorkerFunction,
    HiveQueueWorkerProps
} from "./types/index.js";
