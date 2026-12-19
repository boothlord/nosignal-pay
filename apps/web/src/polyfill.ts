// The Stellar SDK and our packages use Node's Buffer. Must load before them.
import { Buffer } from "buffer";

(globalThis as unknown as { Buffer: typeof Buffer }).Buffer ??= Buffer;
