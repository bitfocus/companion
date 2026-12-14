import { workerData } from 'node:worker_threads'
import workerPool from 'workerpool'

// Like a thread which is slow to start up
if (workerData?.bootDelayMs) {
	const start = Date.now()
	while (Date.now() - start < workerData.bootDelayMs) {
		// Busy
	}
}

workerPool.worker({
	stall: () => {
		for (;;) {
			// Never returns, like a renderer which has locked up
		}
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
