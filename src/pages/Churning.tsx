import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { churningRules } from '../db/seed-data';
import type { ChurningRule } from '../db/types';
import HotelFamilyEligibility from '../components/HotelFamilyEligibility';
import BankOfAmericaEligibility from '../components/BankOfAmericaEligibility';
import IssuerEligibilityCard from '../components/IssuerEligibilityCard';
import { useCurrentDate } from '../hooks/useCurrentDate';
import { evaluateChurningRule } from '../utils/churning';
import { formatDateLabel, getLocalDateString } from '../utils/quarterly-rewards';

const leftIssuers = ['Chase', 'Amex'] as const;
const rightIssuers = ['Capital One', 'Citi', 'U.S. Bank', 'Bilt'] as const;
const chase524Rule = churningRules.find(r => r.id === 'chase-5-24')!;

export default function Churning() {
  const cards = useLiveQuery(() => db.cards.toArray());
  const signupBonuses = useLiveQuery(() => db.signupBonuses.toArray());
  const today = getLocalDateString(useCurrentDate());
  const allCards = cards ?? [];
  const allBonuses = signupBonuses ?? [];

  const chase524 = evaluateChurningRule(chase524Rule, allCards, today, allBonuses);
  const fiveOfTwentyFour = chase524.currentCount ?? 0;

  const heroCountColor =
    chase524.status === 'restricted'
      ? 'var(--accent-red)'
      : chase524.status === 'advisory'
        ? '#f59e0b'
        : 'var(--accent-green)';

  const renderIssuerCard = (issuer: string) => {
    const rules = churningRules.filter((r: ChurningRule) => r.issuer === issuer);
    return (
      <IssuerEligibilityCard
        key={issuer}
        issuer={issuer}
        rules={rules}
        cards={allCards}
        signupBonuses={allBonuses}
        today={today}
      />
    );
  };

  return (
    <div className="page animate-in">
      <div className="page-header">
        <h1>Churning</h1>
      </div>

      <div className="churning-duo-board">
        <div className="churning-left-pane">
          {/* 5/24 Counter */}
          <div className="glass-card churning-hero-card">
            <div className="churning-hero-count">
              <span style={{ color: heroCountColor }}>
                {fiveOfTwentyFour}
              </span>
              <span className="text-muted">/5</span>
            </div>
            <div className="text-sm text-muted mt-sm">Cards opened in last 24 months</div>
            <div className="mt-sm">
              {chase524.status === 'restricted' ? (
                <span className="badge badge-red">✗ Over 5/24 — Chase will likely deny</span>
              ) : chase524.status === 'advisory' ? (
                <span className="badge badge-warning">? 5/24 status incomplete — opening dates needed</span>
              ) : (
                <span className="badge badge-green">✓ Under 5/24 — Eligible for Chase</span>
              )}
            </div>
            {chase524.status === 'restricted' && (
              <div className="churning-hero-next-eligible mt-sm" data-testid="five-twenty-four-next-eligible">
                {chase524.nextEligibleDate ? (
                  <>Next eligible: <strong>{formatDateLabel(chase524.nextEligibleDate)}</strong></>
                ) : (
                  chase524.eligibilityNote
                )}
              </div>
            )}
            {chase524.status === 'advisory' && chase524.eligibilityNote && (
              <div className="churning-hero-next-eligible text-muted mt-sm" data-testid="five-twenty-four-next-eligible">
                {chase524.eligibilityNote}
              </div>
            )}
          </div>

          <HotelFamilyEligibility cards={allCards} />

          <div className="section-header mt-lg">
            <span className="section-title">Primary Issuer Rules</span>
          </div>
          <div className="churning-issuer-grid">
            {leftIssuers.map(renderIssuerCard)}
          </div>
        </div>

        <div className="churning-right-pane">
          <div className="section-header mt-lg">
            <span className="section-title">Issuer Eligibility</span>
          </div>
          <div className="churning-issuer-grid">
            {rightIssuers.map(renderIssuerCard)}
            <BankOfAmericaEligibility cards={cards} signupBonuses={allBonuses} />
          </div>
        </div>
      </div>
    </div>
  );
}
