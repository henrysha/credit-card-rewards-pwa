import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import {
  markSpendingQuotaFull,
  resetSpendingQuota,
  updateCard,
  upsertSpendingQuota,
} from '../db/helpers';
import type { BiltObsidianBonusCategory, CardTemplate, QuarterlyReward, UserCard } from '../db/types';
import { useCurrentDate } from '../hooks/useCurrentDate';
import {
  DEFAULT_BILT_OBSIDIAN_CATEGORY,
  extractCardCapPools,
  formatCurrency,
  hasSelectableBonusCategory,
  isQuotaFull,
  sanitizeSpentAmount,
  type CardCapPool,
} from '../utils/spending-quotas';
import { useToast } from './ToastContext';

interface SpendingQuotasSectionProps {
  card: UserCard;
  template: CardTemplate;
  quarterlyRewards?: QuarterlyReward[];
  readOnly?: boolean;
}

export function SpendingQuotasSection({
  card,
  template,
  quarterlyRewards,
  readOnly = false,
}: SpendingQuotasSectionProps) {
  const cardId = card.id!;
  const now = useCurrentDate();
  const { showToast } = useToast();

  const quotas = useLiveQuery(
    () => db.spendingQuotas.where('cardId').equals(cardId).toArray(),
    [cardId],
  );

  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const hasBonusChoice = hasSelectableBonusCategory(template);
  const selectedBonusCategory: BiltObsidianBonusCategory =
    card.selectedBonusCategory ?? DEFAULT_BILT_OBSIDIAN_CATEGORY;

  const activeManualRewards = (quarterlyRewards ?? []).filter(r => r.status === 'active');
  const pools = extractCardCapPools(template, activeManualRewards, now, {
    openedDate: card.openedDate,
    selectedBonusCategory,
  });

  if (pools.length === 0 && !hasBonusChoice) return null;

  const getSpentForPool = (pool: CardCapPool): number => {
    const record = quotas?.find(q => q.capGroup === pool.capGroup && q.periodKey === pool.periodKey);
    return sanitizeSpentAmount(record?.spentAmount ?? 0);
  };

  const getDraftKey = (pool: CardCapPool) => `${pool.capGroup}::${pool.periodKey}`;

  const handleSelectBonusCategory = async (choice: BiltObsidianBonusCategory) => {
    if (readOnly || choice === selectedBonusCategory) return;
    await updateCard(cardId, { selectedBonusCategory: choice });
    showToast(`3x bonus category set to ${choice === 'dining' ? 'Dining' : 'Grocery'}`);
  };

  const clearDraft = (key: string) => {
    setDrafts(prev => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleSave = async (pool: CardCapPool) => {
    const key = getDraftKey(pool);
    const raw = drafts[key];
    if (raw === undefined) return;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < 0) {
      showToast('Enter a valid non-negative dollar amount');
      return;
    }
    try {
      await upsertSpendingQuota({
        cardId,
        capGroup: pool.capGroup,
        capPeriod: pool.capPeriod,
        capResetBasis: pool.capResetBasis,
        periodKey: pool.periodKey,
        capAmount: pool.capAmount,
        spentAmount: parsed,
        now,
      });
      clearDraft(key);
      showToast(`${pool.capLabel} spend updated`);
    } catch (err) {
      clearDraft(key);
      showToast(err instanceof Error ? err.message : 'Quota period changed — refresh and try again.');
    }
  };

  const handleMarkFull = async (pool: CardCapPool) => {
    const key = getDraftKey(pool);
    try {
      await markSpendingQuotaFull({
        cardId,
        capGroup: pool.capGroup,
        capPeriod: pool.capPeriod,
        capResetBasis: pool.capResetBasis,
        periodKey: pool.periodKey,
        capAmount: pool.capAmount,
        now,
      });
      clearDraft(key);
      showToast(`${pool.capLabel} marked full`);
    } catch (err) {
      clearDraft(key);
      showToast(err instanceof Error ? err.message : 'Quota period changed — refresh and try again.');
    }
  };

  const handleReset = async (pool: CardCapPool) => {
    const key = getDraftKey(pool);
    try {
      await resetSpendingQuota({
        cardId,
        capGroup: pool.capGroup,
        capPeriod: pool.capPeriod,
        capResetBasis: pool.capResetBasis,
        periodKey: pool.periodKey,
        capAmount: pool.capAmount,
        now,
      });
      clearDraft(key);
      showToast(`${pool.capLabel} reset to $0`);
    } catch (err) {
      clearDraft(key);
      showToast(err instanceof Error ? err.message : 'Quota period changed — refresh and try again.');
    }
  };

  return (
    <div className="glass-card mt-md" data-testid="spending-quotas-section">
      <div className="section-header mb-sm">
        <h3 className="section-title">Earning Quotas</h3>
      </div>

      {hasBonusChoice && (
        <div className="quota-bonus-choice mb-sm" data-testid="bonus-category-selector">
          <div className="text-xs text-secondary mb-xs">Selected 3x Bonus Category</div>
          <div className="flex gap-xs flex-wrap">
            <button
              type="button"
              className={`btn btn-sm ${selectedBonusCategory === 'dining' ? 'btn-primary' : 'btn-secondary'}`}
              data-testid="select-bonus-dining"
              disabled={readOnly}
              onClick={() => void handleSelectBonusCategory('dining')}
            >
              Dining (Uncapped)
            </button>
            <button
              type="button"
              className={`btn btn-sm ${selectedBonusCategory === 'grocery' ? 'btn-primary' : 'btn-secondary'}`}
              data-testid="select-bonus-grocery"
              disabled={readOnly}
              onClick={() => void handleSelectBonusCategory('grocery')}
            >
              Grocery ($25K/yr cap)
            </button>
          </div>
          {selectedBonusCategory === 'dining' && (
            <div className="text-xs text-muted mt-xs">
              Dining earns uncapped 3x. Switch to Grocery to track the $25,000/calendar year cap.
            </div>
          )}
        </div>
      )}

      {pools.length > 0 && (
        <div className="quota-pool-list">
          {pools.map(pool => {
            const spent = getSpentForPool(pool);
            const full = isQuotaFull(spent, pool.capAmount);
            const pct = pool.capAmount > 0 ? Math.min(100, (spent / pool.capAmount) * 100) : 0;
            const remaining = Math.max(0, pool.capAmount - spent);
            const draftKey = getDraftKey(pool);
            const inputValue = drafts[draftKey] ?? String(spent);

            return (
              <div
                key={draftKey}
                className={`quota-pool-item ${full ? 'quota-pool-full' : ''}`}
                data-testid="quota-pool-item"
                data-cap-group={pool.capGroup}
                data-period-key={pool.periodKey}
              >
                <div className="quota-pool-header">
                  <div className="quota-pool-title-wrap">
                    <span className="quota-pool-label">{pool.capLabel}</span>
                    <span className="badge badge-gold">{pool.periodLabel}</span>
                    {full && <span className="badge badge-red" data-testid="quota-full-badge">Cap Full</span>}
                  </div>
                  <span className="quota-pool-progress-text" data-testid="quota-progress-text">
                    {formatCurrency(spent)} / {formatCurrency(pool.capAmount)}
                  </span>
                </div>

                <div className="progress-bar mt-xs">
                  <div
                    className={`progress-bar-fill ${full ? 'quota-full' : ''}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>

                <div className="quota-pool-meta">
                  <span className="text-xs text-muted">
                    {full ? 'Cap reached — excluded from Rewards' : `${formatCurrency(remaining)} remaining`}
                  </span>
                </div>

                {!readOnly && (
                  <div className="quota-pool-controls">
                    <div className="quota-spend-input-wrap">
                      <span className="quota-currency-prefix">$</span>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        className="form-input quota-spend-input"
                        aria-label={`Spent amount for ${pool.capLabel}`}
                        data-testid={`quota-input-${pool.capGroup}`}
                        value={inputValue}
                        onChange={e => setDrafts(prev => ({ ...prev, [draftKey]: e.target.value }))}
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleSave(pool);
                          }
                        }}
                      />
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      data-testid={`quota-save-${pool.capGroup}`}
                      onClick={() => void handleSave(pool)}
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      data-testid={`quota-mark-full-${pool.capGroup}`}
                      disabled={full}
                      onClick={() => void handleMarkFull(pool)}
                    >
                      Mark full
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      data-testid={`quota-reset-${pool.capGroup}`}
                      disabled={spent <= 0}
                      onClick={() => void handleReset(pool)}
                    >
                      Reset
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
