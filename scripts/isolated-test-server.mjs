import { app } from '../server/app.js';

const port = Number(process.env.TEST_SERVER_PORT || 3000);
const server = app.listen(port, '127.0.0.1');
const stop = () => server.close(() => process.exit(0));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
