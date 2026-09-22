import CTGTest from "ctg-js-test";
import CTGTestConsoleFormatter from "ctg-js-test/formatter/console";
import CTGTestResult from "ctg-js-test/result";

import errorClass from "./conformance/errorClass.ts";
import registration from "./conformance/registration.ts";
import directSendValidation from "./conformance/directSendValidation.ts";
import startAndBasicProcessing from "./conformance/startAndBasicProcessing.ts";
import delegation from "./conformance/delegation.ts";
import environment from "./conformance/environment.ts";
import errorConvergence from "./conformance/errorConvergence.ts";
import taskLifecycleGuards from "./conformance/taskLifecycleGuards.ts";
import idleAndStarvation from "./conformance/idleAndStarvation.ts";
import concurrency from "./conformance/concurrency.ts";

const state = await CTGTest.init("hive-queue conformance")
    .chain("error class", errorClass)
    .chain("registration", registration)
    .chain("direct send validation", directSendValidation)
    .chain("start and basic processing", startAndBasicProcessing)
    .chain("delegation", delegation)
    .chain("environment", environment)
    .chain("error convergence", errorConvergence)
    .chain("task lifecycle guards", taskLifecycleGuards)
    .chain("idle and starvation", idleAndStarvation)
    .chain("concurrency", concurrency)
    .start(undefined, {
        haltOnFailure: false,
        timeout: 1000
    });

console.log(CTGTestConsoleFormatter.format(state));

if (state.status === CTGTestResult.STATUS.FAIL || state.status === CTGTestResult.STATUS.ERROR) {
    throw new Error("HiveQueue conformance suite failed.");
}
