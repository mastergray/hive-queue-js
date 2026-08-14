import { HiveQueueError } from "../../src/index.ts";

export const wait = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));

export const throwsHiveQueueError = (fn: () => unknown, code: number): boolean => {
    try {
        fn();
        return false;
    } catch (err) {
        return HiveQueueError.is(err) && err.code === code;
    }
};

export const rejectsHiveQueueError = async (fn: () => Promise<unknown>, code: number): Promise<boolean> => {
    try {
        await fn();
        return false;
    } catch (err) {
        return HiveQueueError.is(err) && err.code === code;
    }
};

export const isHiveQueueError = (value: unknown, code: number): boolean => {
    return HiveQueueError.is(value) && value.code === code;
};

