/** The lines of Nitro a module can be written for. */
import type { NitroEmitters, NitroLine } from './nitro'
import { nitro037 } from './nitro037'
import { nitro1 } from './nitro1'

export const NITRO_LINES: Record<NitroLine, NitroEmitters> = { '1.0': nitro1, '0.37': nitro037 }
