import { safetyActions } from './safety.js';
import { practiceDesk } from './service.js';
import { professionalAccess, professionalActions } from './professionals.js';
import { costActions } from './costs.js';
import { executionActions } from './execution.js';

export const commands={...professionalActions,...costActions,...executionActions,...safetyActions};
export const createPracticeOffice=({store,authenticate,clock})=>practiceDesk({
  store,authenticate,clock,professionalAccess,handlers:commands
});
