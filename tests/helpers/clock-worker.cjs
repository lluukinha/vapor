// Deterministic calendar tests run the unmodified catalogue worker under a fixed clock.
const { workerData } = require('node:worker_threads');
const RealDate=Date;
global.Date=class extends RealDate { constructor(...args){super(...(args.length?args:[workerData.now]));} static now(){return workerData.now;} };
require('../../dist-electron/util/catalogue-worker.js');
