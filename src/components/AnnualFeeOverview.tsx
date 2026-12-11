import { Link } from 'react-router-dom';
import { getCardTemplate } from '../db/helpers';
import type { UserCard } from '../db/types';
import { useCurrentDate } from '../hooks/useCurrentDate';
import { buildAnnualFeeOverview } from '../utils/annual-fee-overview';
import { getLocalDateString } from '../utils/quarterly-rewards';
import './AnnualFeeOverview.css';

const dollars = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', minimumFractionDigits: 0,
});
const dayLabel = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
const monthLabel = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' });
const monthAndYear = new Intl.DateTimeFormat('en-US', {
  month: 'long', year: 'numeric', timeZone: 'UTC',
});

export function AnnualFeeOverview({ cards }: { cards: UserCard[] }) {
  const today = getLocalDateString(useCurrentDate());
  const { yearlyTotal, unknownFees, months, entries, next } = buildAnnualFeeOverview(cards, getCardTemplate, today);
  const peak = Math.max(...months.map(month => month.amount));
  const hasPaidCards = entries.some(entry => entry.amount !== null && entry.amount > 0);

  return (
    <section className="annual-fees" aria-labelledby="annual-fees-title">
      <h2 id="annual-fees-title">Annual Fees</h2>
      <div className="annual-fees-summary">
        <div>
          <div className="annual-fees-label">{unknownFees ? 'Known annual fees' : 'Total annual fees'}</div>
          <strong className="annual-fees-total">{dollars.format(yearlyTotal)}<small> / year</small></strong>
        </div>
        <div>
          <div className="annual-fees-label">Next expected fee</div>
          {next ? (
            <>
              <strong>{dayLabel.format(new Date(next.date))} · {dollars.format(next.amount)}</strong>
              <div className="annual-fees-label">
                {next.name} · {next.daysAway === 0 ? 'Today' : `In ${next.daysAway} day${next.daysAway === 1 ? '' : 's'}`}
              </div>
            </>
          ) : (
            <strong>{hasPaidCards ? 'No fee dates set' : unknownFees ? 'No known fees scheduled' : 'No annual fees due'}</strong>
          )}
        </div>
      </div>
      <details className="annual-fees-details">
        <summary>Fee timeline &amp; card breakdown</summary>
        {peak > 0 && (
          <>
            <h3>Expected fees by month</h3>
            <ol className="annual-fees-months" aria-label="Expected fees by month, starting this month" role="list">
              {months.map(month => {
                const firstDay = new Date(`${month.key}-01`);
                return (
                  <li key={month.key}>
                    <span className="sr-only">{monthAndYear.format(firstDay)}: </span>
                    <span className="annual-fees-month-amount">{dollars.format(month.amount)}</span>
                    <span className="annual-fees-bar-track" aria-hidden="true">
                      <span style={{ height: `${month.amount / peak * 100}%` }} />
                    </span>
                    <time dateTime={month.key} aria-hidden="true">{monthLabel.format(firstDay)}</time>
                  </li>
                );
              })}
            </ol>
          </>
        )}
        <h3>Fees by card</h3>
        <ul className="annual-fees-cards" role="list">
          {entries.map(({ card, name, amount, date }) => (
            <li key={card.id}>
              <div>
                {card.id === undefined ? name : <Link to={`/card/${card.id}`}>{name}</Link>}
                {card.lastFourDigits && <span className="annual-fees-label"> · •••• {card.lastFourDigits}</span>}
              </div>
              <div className="annual-fees-card-value">
                <strong>{amount === null ? 'Unknown fee' : dollars.format(amount)}</strong>
                {date
                  ? <time dateTime={date}>{dayLabel.format(new Date(date))}</time>
                  : <span>{amount === 0 ? 'No annual fee' : amount === null ? 'Not in catalog' : 'Date not set'}</span>}
              </div>
            </li>
          ))}
        </ul>
      </details>
      <p className="annual-fees-label">
        Based on active cards’ listed fees and saved dates. Actual charges and waivers may differ.
      </p>
    </section>
  );
}
