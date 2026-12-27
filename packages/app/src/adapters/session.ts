import type { FirmwareModel, SetupSession } from '@aptio/contracts';
import { createSession as create } from '@aptio/form-engine';

export const createSession = (model: FirmwareModel): SetupSession => create(model);
