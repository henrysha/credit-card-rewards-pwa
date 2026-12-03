import { getCardTemplate } from '../db/helpers';
import { churningRules } from '../db/seed-data';
import type { SignupBonus, UserCard } from '../db/types';
import { useCurrentDate } from '../hooks/useCurrentDate';
import { evaluateChurningRule, summarizeIssuerEligibility } from '../utils/churning';
import { formatDateLabel, getLocalDateString } from '../utils/quarterly-rewards';

export default function BankOfAmericaEligibility({
  cards,
  signupBonuses = [],
}: {
  cards: UserCard[] | undefined;
  signupBonuses?: SignupBonus[];
}) {
  const today = getLocalDateString(useCurrentDate());
  const rules = churningRules.filter(rule => rule.issuer === 'Bank of America');
  const ruleResults = rules.map(rule => ({
    rule,
    result: cards ? evaluateChurningRule(rule, cards, today, signupBonuses) : undefined,
  }));
  const summary = cards
    ? summarizeIssuerEligibility(
        'Bank of America',
        ruleResults.map(entry => entry.result!),
      )
    : undefined;

  const summaryBadgeClass =
    summary?.status === 'eligible'
      ? 'badge-green'
      : summary?.status === 'restricted'
        ? 'badge-red'
        : 'badge-warning';

  return (
    <section className="glass-card" aria-labelledby="boa-eligibility">
      <div className="flex justify-between items-center mb-md">
        <h3 id="boa-eligibility">Bank of America</h3>
        {summary && (
          <span className={`badge ${summaryBadgeClass}`}>
            {summary.badgeText}
          </span>
        )}
      </div>

      {summary?.status === 'restricted' && summary.nextEligibleDate && (
        <div className="issuer-next-eligible mb-md">
          Reported 2/3/4 personal limit clears: <strong>{formatDateLabel(summary.nextEligibleDate)}</strong>
        </div>
      )}

      {ruleResults.map(({ rule, result }) => {
        const [cardId] = rule.affectedCards ?? [];
        const termsUrl = cardId ? getCardTemplate(cardId)?.signupBonus.termsUrl : undefined;
        const sourceUrl = termsUrl ?? rule.sourceUrl;
        const showAlwaysBadge = rule.id === 'boa-atmos-ascent-history';
        const showBadge = result?.badgeText && (showAlwaysBadge || result.status !== 'eligible');

        return (
          <div key={rule.id} className="rule-card" data-rule-id={rule.id}>
            <div className="rule-name">{rule.ruleName}</div>
            <div className="rule-desc">{rule.description}</div>
            {showBadge && (
              <div className="mt-sm">
                <span
                  className={`badge ${
                    result.status === 'eligible'
                      ? 'badge-green'
                      : result.status === 'restricted'
                        ? 'badge-red'
                        : 'badge-warning'
                  }`}
                >
                  {result.badgeText}
                </span>
              </div>
            )}
            {result?.eligibilityNote && (
              <div
                className={`rule-eligibility-note ${
                  result.status === 'restricted' ? 'rule-eligibility-restricted' : 'rule-eligibility-advisory'
                }`}
              >
                {result.eligibilityNote}
              </div>
            )}
            {sourceUrl && (
              <a className="text-sm rule-source-link" href={sourceUrl} target="_blank" rel="noopener noreferrer">
                {termsUrl ? 'View Bank of America offer terms' : 'Read the reported approval limits'}
              </a>
            )}
          </div>
        );
      })}
    </section>
  );
}
