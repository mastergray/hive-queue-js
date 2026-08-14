import CTGTest from "ctg-js-test";
import CTGTestPredicates from "ctg-js-test/predicates";
import { HiveQueue, HiveQueueError } from "../../src/index.ts";
import { isHiveQueueError, wait } from "./helpers.ts";

export default CTGTest.init("task lifecycle guards")
    .assert("done twice halts with DONE_AFTER_DONE", async () => {
        let halted: unknown;

        await HiveQueue.init()
            .worker("a", async ({ done }) => {
                await done();
                await done();
            })
            .onHalt(async (value) => {
                halted = value;
            })
            .start({
                to: "a",
                data: null
            });

        await wait();
        return isHiveQueueError(halted, HiveQueueError.Code.DONE_AFTER_DONE);
    }, CTGTestPredicates.isTrue())
    .assert("done then halt halts with HALT_AFTER_DONE", async () => {
        let halted: unknown;

        await HiveQueue.init()
            .worker("a", async ({ done, halt }) => {
                await done();
                await halt(1);
            })
            .onHalt(async (value) => {
                halted = value;
            })
            .start({
                to: "a",
                data: null
            });

        await wait();
        return isHiveQueueError(halted, HiveQueueError.Code.HALT_AFTER_DONE);
    }, CTGTestPredicates.isTrue())
    .assert("done then setEnv halts with SET_ENV_AFTER_DONE", async () => {
        let halted: unknown;

        await HiveQueue.init<{ value: number }>({
            env: {
                value: 1
            }
        })
            .worker("a", async ({ done, setEnv }) => {
                await done();
                setEnv((env) => env);
            })
            .onHalt(async (value) => {
                halted = value;
            })
            .start({
                to: "a",
                data: null
            });

        await wait();
        return isHiveQueueError(halted, HiveQueueError.Code.SET_ENV_AFTER_DONE);
    }, CTGTestPredicates.isTrue());

