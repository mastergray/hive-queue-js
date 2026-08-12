import {HiveQueue} from "../src/index.ts";



HiveQueue.init({env:{"total":10}})
    .worker("add", async ({task, send, done, halt, env}) => {
        setTimeout(async () => {
            const total = task.data + 1;
            await send("checker", total);
            await done();
        }, 100);
    })
    .worker("checker", async ({task, send, done, halt, env}) => {
        const current = task.data;
        const total = env.total;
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
    