/// <reference types="vite/client" />

declare const __APP_VERSION__: string;
declare module 'virtual:analyser-version' { export const ANALYSER_VERSION: string }
/** True only under the dev server, whatever NODE_ENV says. */
declare const __DEV_TOOLS__: boolean;
