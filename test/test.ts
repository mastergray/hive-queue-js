import {HiveQueue} from "../src/index.ts";

// Definie what type shared mutable state is:
type Env = {total:number};

// Add 1 to shared total until we hit the value of total:
HiveQueue.init<Env>({env:{"total":10}})
    .worker("add", async ({task, send, done, halt}) => {
        setTimeout(async () => {
            const total = task.data + 1;
            await send("checker", total);
            await done();
        }, 100);
    })
    .worker("checker", async ({task, send, done, halt, getEnv}) => {
        const current = task.data;
        const {total} = getEnv();
        console.log(`${total} / ${current}`);
        if (current < total ) {
            await send("add", current)
            await done();
        } else {
             halt(true)
        }
    })
    .onHalt(async (data) => {
        if (data === true) {
            console.log("Success!");
        } else {
            console.error(data);
        }
    })
    .start({
        "to":"checker",
        "data": 0 
    });
    