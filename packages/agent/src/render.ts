import type { AgentDecision } from '@parenting-assistant/contracts';

export function renderAgentDecision(decision: AgentDecision): string {
  const parts = [decision.answer.conclusion];
  if (decision.answer.explanation) parts.push(decision.answer.explanation);
  if (decision.answer.actions.length > 0) {
    parts.push(
      `现在可以这样做：\n${decision.answer.actions.map((item) => `- ${item}`).join('\n')}`,
    );
  }
  if (decision.answer.observe.length > 0) {
    parts.push(`接下来观察：\n${decision.answer.observe.map((item) => `- ${item}`).join('\n')}`);
  }
  if (decision.answer.escalation) parts.push(decision.answer.escalation);
  if (decision.clarification) parts.push(decision.clarification.question);
  return parts.join('\n\n');
}
