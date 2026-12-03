import { getCardTemplate } from '../db/helpers';
import type { ChurningRule, SignupBonus, UserCard } from '../db/types';
import {
  evaluateChurningRule,
  isValidCalendarDate,
  localMonthsSince,
  summarizeIssuerEligibility,
} from '../utils/churning';
import { formatDateLabel } from '../utils/quarterly-rewards';

interface IssuerEligibilityCardProps {
  issuer: string;
  rules: ChurningRule[];
  cards: UserCard[];
  signupBonuses: SignupBonus[];
  today: string;
}

export default function IssuerEligibilityCard({
  issuer,
  rules,
  cards,
  signupBonuses,
  today,
}: IssuerEligibilityCardProps) {
  const issuerCards = cards
    .filter(c => getCardTemplate(c.cardTemplateId)?.issuer === issuer)
    .sort((a, b) => {
      const aValid = isValidCalendarDate(a.openedDate);
      const bValid = isValidCalendarDate(b.openedDate);
      if (aValid && bValid) return b.openedDate.localeCompare(a.openedDate);
      if (aValid) return -1;
      if (bValid) return 1;
      return 0;
    });

  const lastCard = issuerCards[0];
  const lastCardMonths = lastCard ? localMonthsSince(lastCard.openedDate, today) : undefined;
  const ruleResults = rules.map(rule => ({
    rule,
    result: evaluateChurningRule(rule, cards, today, signupBonuses),
  }));
  const summary = summarizeIssuerEligibility(
    issuer,
    ruleResults.map(entry => entry.result),
  );

  const summaryBadgeClass =
    summary.status === 'eligible'
      ? 'badge-green'
      : summary.status === 'restricted'
        ? 'badge-red'
        : 'badge-warning';

  return (
    <section className="glass-card" aria-label={issuer}>
      <div className="flex justify-between items-center mb-md">
        <h3>{issuer}</h3>
        <span className={`badge ${summaryBadgeClass}`}>
          {summary.badgeText}
        </span>
      </div>

      {summary.status === 'restricted' && summary.nextEligibleDate && (
        <div className="issuer-next-eligible mb-md">
          Next eligible to apply: <strong>{formatDateLabel(summary.nextEligibleDate)}</strong>
        </div>
      )}

      {lastCard && (
        <div className="text-sm text-muted mb-md">
          Last opened: {getCardTemplate(lastCard.cardTemplateId)?.name}
          {lastCardMonths !== undefined ? ` (${lastCardMonths}mo ago)` : ''}
        </div>
      )}

      {ruleResults.map(({ rule, result }) => (
        <div key={rule.id} className="rule-card" data-rule-id={rule.id}>
          <div className="rule-card-header">
            <div className="rule-name">{rule.ruleName}</div>
            {result.status !== 'eligible' && result.badgeText && (
              <span className={`badge ${result.status === 'restricted' ? 'badge-red' : 'badge-warning'}`}>
                {result.badgeText}
              </span>
            )}
          </div>
          <div className="rule-desc">{rule.description}</div>
          {result.eligibilityNote && (
            <div
              className={`rule-eligibility-note ${
                result.status === 'restricted' ? 'rule-eligibility-restricted' : 'rule-eligibility-advisory'
              }`}
            >
              {result.eligibilityNote}
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
