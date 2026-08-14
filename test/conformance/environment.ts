import CTGTest from "ctg-js-test";
import CTGTestPredicates from "ctg-js-test/predicates";
import { HiveQueue, HiveQueueError } from "../../src/index.ts";
import { isHiveQueueError, throwsHiveQueueError, wait } from "./helpers.ts";

type CounterEnv = {
    count: number;
    total: number;
};

export default CTGTest.init("environment")
    .assert("function env is rejected at construction", () => {
        return throwsHiveQueueError(() => {
            HiveQueue.init({
                env: (() => true) as never
            });
        }, HiveQueueError.Code.INVALID_ENV);
    }, CTGTestPredicates.isTrue())
    .assert("setEnv replacement is visible through getEnv", async () => {
        let halted: unknown;

        await HiveQueue.init<CounterEnv>({
            env: {
                count: 0,
                total: 2
            }
        })
            .worker("increment", async ({ task, halt, getEnv, setEnv }) => {
                setEnv((env) => ({
                    ...env,
                    count: env.count + task.data
                }));

                await halt(getEnv().count);
            })
            .onHalt(async (value) => {
                halted = value;
            })
            .start({
                to: "increment",
                data: 2
            });

        return halted;
    }, CTGTestPredicates.equals(2))
    .assert("setEnv cannot install function env", async () => {
        let halted: unknown;

        await HiveQueue.init<CounterEnv>({
            env: {
                count: 0,
                total: 1
            }
        })
            .worker("bad", async ({ setEnv }) => {
                setEnv(() => (() => true) as never);
            })
            .onHalt(async (value) => {
                halted = value;
            })
            .start({
                to: "bad",
                data: null
            });

        return isHiveQueueError(halted, HiveQueueError.Code.INVALID_ENV);
    }, CTGTestPredicates.isTrue())
    .assert("primitive env is accepted", async () => {
        let halted: unknown;

        await HiveQueue.init<number>({
            env: 5
        })
            .worker("read", async ({ halt, getEnv }) => {
                await halt(getEnv());
            })
            .onHalt(async (value) => {
                halted = value;
            })
            .start({
                to: "read",
                data: null
            });

        return halted;
    }, CTGTestPredicates.equals(5))
    .assert("getEnv after done is guarded", async () => {
        let halted: unknown;

        await HiveQueue.init<CounterEnv>({
            env: {
                count: 0,
                total: 1
            }
        })
            .worker("guard", async ({ done, getEnv }) => {
                await done();
                getEnv();
            })
            .onHalt(async (value) => {
                halted = value;
            })
            .start({
                to: "guard",
                data: null
            });

        await wait();
        return isHiveQueueError(halted, HiveQueueError.Code.GET_ENV_AFTER_DONE);
    }, CTGTestPredicates.isTrue());

