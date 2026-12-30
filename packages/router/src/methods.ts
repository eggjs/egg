import { METHODS } from 'node:http';

/** HTTP methods supported by Node.js, in lower case */
export const methods: string[] = METHODS.map((method) => method.toLowerCase());
