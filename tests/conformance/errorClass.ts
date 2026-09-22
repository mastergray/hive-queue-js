import CTGTest from "ctg-js-test";
import CTGTestPredicates from "ctg-js-test/predicates";
import { HiveQueueError } from "../../src/index.ts";

export default CTGTest.init("error class")
    .assert("factory assigns code and category", () => {
        const err = HiveQueueError.UNKNOWN_RECEIVER("printer");
        return err.code === HiveQueueError.Code.UNKNOWN_RECEIVER && err.category === "routing";
    }, CTGTestPredicates.isTrue())
    .assert("is narrows queue errors", () => {
        return HiveQueueError.is(HiveQueueError.INVALID_TASK()) && !HiveQueueError.is(new Error("native"));
    }, CTGTestPredicates.isTrue())
    .assert("log uses default category and code format", () => {
        const err = HiveQueueError.UNKNOWN_SENDER("producer");
        const original = console.error;
        let logged = "";

        console.error = (value?: unknown) => {
            logged = String(value);
        };

        try {
            err.log();
        } finally {
            console.error = original;
        }

        return logged;
    }, CTGTestPredicates.equals("[routing:2000] No worker ID \"producer\" To Send From!"))
    .assert("log formatter receives message code and category", () => {
        const err = HiveQueueError.INVALID_ENV();
        const original = console.error;
        let logged = "";

        console.error = (value?: unknown) => {
            logged = String(value);
        };

        try {
            err.log((message, code, category) => `${category}:${code}:${message}`);
        } finally {
            console.error = original;
        }

        return logged;
    }, CTGTestPredicates.equals("configuration:4000:HiveQueueEnv Cannot Be A Function!"))
    .assert("invalid concurrency factory is a configuration error", () => {
        const err = HiveQueueError.INVALID_CONCURRENCY();
        return err.code === 4002 && err.category === "configuration";
    }, CTGTestPredicates.isTrue())
    .assert("halt handler failure preserves cause", () => {
        const cause = new Error("halt failed");
        const err = HiveQueueError.HALT_HANDLER_FAILED(cause);

        return err.code === HiveQueueError.Code.HALT_HANDLER_FAILED
            && err.category === "configuration"
            && err.cause === cause;
    }, CTGTestPredicates.isTrue());
