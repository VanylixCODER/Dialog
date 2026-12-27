// The microphone itself is handled by public/js/mic.js, which the old design uses too.
import { microphones } from "../../../public/js/mic.js";
import { audioCtx } from "../lib/sound";
import { android, desktop } from "../lib/native";
export const { openMic, micError, micName, setMode, wanted, watchMic } = microphones({ audioCtx, desktop: !!desktop, android: !!android });
