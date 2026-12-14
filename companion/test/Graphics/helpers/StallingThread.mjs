import { execFileSync } from 'node:child_process'
import { workerData } from 'node:worker_threads'
import workerPool from 'workerpool'

// Like a thread which is slow to start up
if (workerData?.bootDelayMs) {
	const start = Date.now()
	while (Date.now() - start < workerData.bootDelayMs) {
		// Busy
	}
}
// Like a thread which is stuck in native code as it starts up, where it can't be terminated, until it returns
if (workerData?.bootNativeStallMs) {
	execFileSync(process.execPath, ['-e', `setTimeout(() => {}, ${workerData.bootNativeStallMs})`])
}

workerPool.worker({
	stall: () => {
		for (;;) {
			// Never returns, like a renderer which has locked up
		}
	},
	// Blocks in native code, where the thread can't be terminated, until it returns
	nativeStall: (ms) => {
		execFileSync(process.execPath, ['-e', `setTimeout(() => {}, ${ms})`])
	},
	add: (a, b) => a + b,
	// Takes a while, like a draw
	busy: (ms) => {
		const start = Date.now()
		while (Date.now() - start < ms) {
			// Busy
		}
		return ms
	},
})
