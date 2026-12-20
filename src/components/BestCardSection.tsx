import { useCurrentDate } from '../hooks/useCurrentDate';
import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import {
  getCardTemplate,
  markSpendingQuotaFull,
  resetSpendingQuota,
  upsertSpendingQuota,
} from '../db/helpers';
import {
  getBestCardPerCategory,
  type BestCardQuotaInfo,
  type CardRewardInput,
} from '../utils/rewards';
import { formatCurrency } from '../utils/spending-quotas';
import { useNavigate } from 'react-router-dom';
import { useToast } from './ToastContext';

const ChevronDown = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="best-card-chevron">
    <polyline points="6 9 12 15 18 9"></polyline>
  </svg>
);

const ChevronRight = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="best-card-chevron">
    <polyline points="9 18 15 12 9 6"></polyline>
  </svg>
);

export function BestCardSection() {
  const now = useCurrentDate();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const userCards = useLiveQuery(() => db.cards.where('status').equals('active').toArray());
  const activeQuarterlyRewards = useLiveQuery(() => db.quarterlyRewards.where('status').equals('active').toArray());
  const spendingQuotas = useLiveQuery(() => db.spendingQuotas.toArray());
  const [expandedCats, setExpandedCats] = useState<Record<string, boolean>>({});
  const [editingState, setEditingState] = useState<{ key: string; periodKey: string; value: string } | null>(null);

  const cardInputs: CardRewardInput[] = (userCards ?? [])
    .map(uc => {
      const template = getCardTemplate(uc.cardTemplateId);
      if (!template) return null;
      const cardRewards = (activeQuarterlyRewards ?? []).filter(r => r.cardId === uc.id);
      const cardQuotas = (spendingQuotas ?? []).filter(q => q.cardId === uc.id);
      return {
        template,
        userCardId: uc.id,
        nickname: uc.nickname,
        lastFourDigits: uc.lastFourDigits,
        openedDate: uc.openedDate,
        selectedBonusCategory: uc.selectedBonusCategory,
        activeQuarterlyRewards: cardRewards,
        spendingQuotas: cardQuotas,
      } as CardRewardInput;
    })
    .filter((input): input is CardRewardInput => Boolean(input));

  const bestCards = getBestCardPerCategory(cardInputs, now).filter(result => result.multiplier > 0);

  const quarterlyTerms = [...new Set(bestCards.map(result => result.limit).filter((limit): limit is string => Boolean(limit?.startsWith('If activated'))))];

  const navigateToOwnedCard = (cardTemplateId: string, userCardId?: number) => {
    if (userCardId !== undefined) {
      navigate(`/card/${userCardId}`);
      return;
    }
    const card = userCards?.find(userCard => userCard.cardTemplateId === cardTemplateId);
    if (card?.id !== undefined) navigate(`/card/${card.id}`);
  };

  const handleMarkFull = async (quota: BestCardQuotaInfo) => {
    try {
      await markSpendingQuotaFull({
        cardId: quota.cardId,
        capGroup: quota.capGroup,
        capPeriod: quota.capPeriod,
        capResetBasis: quota.capResetBasis,
        periodKey: quota.periodKey,
        capAmount: quota.capAmount,
        now,
      });
      setEditingState(null);
      showToast(`${quota.capLabel} marked full`);
    } catch (err) {
      setEditingState(null);
      showToast(err instanceof Error ? err.message : 'Quota period changed — refresh and try again.');
    }
  };

  const handleResetQuota = async (quota: BestCardQuotaInfo) => {
    try {
      await resetSpendingQuota({
        cardId: quota.cardId,
        capGroup: quota.capGroup,
        capPeriod: quota.capPeriod,
        capResetBasis: quota.capResetBasis,
        periodKey: quota.periodKey,
        capAmount: quota.capAmount,
        now,
      });
      setEditingState(null);
      showToast(`${quota.capLabel} reset to $0`);
    } catch (err) {
      setEditingState(null);
      showToast(err instanceof Error ? err.message : 'Quota period changed — refresh and try again.');
    }
  };

  const handleSaveInlineSpend = async (quota: BestCardQuotaInfo) => {
    if (!editingState || editingState.periodKey !== quota.periodKey) {
      setEditingState(null);
      showToast('Quota period changed — refresh and try again.');
      return;
    }
    const parsed = Number(editingState.value);
    if (!Number.isFinite(parsed) || parsed < 0) {
      showToast('Enter a valid non-negative dollar amount');
      return;
    }
    try {
      await upsertSpendingQuota({
        cardId: quota.cardId,
        capGroup: quota.capGroup,
        capPeriod: quota.capPeriod,
        capResetBasis: quota.capResetBasis,
        periodKey: quota.periodKey,
        capAmount: quota.capAmount,
        spentAmount: parsed,
        now,
      });
      setEditingState(null);
      showToast(`${quota.capLabel} spend updated`);
    } catch (err) {
      setEditingState(null);
      showToast(err instanceof Error ? err.message : 'Quota period changed — refresh and try again.');
    }
  };

  if (cardInputs.length === 0 || bestCards.length === 0) return null;

  return (
    <div className="mt-md" id="dashboard-best-card">
      <div className="section-header mb-sm">
        <span className="section-title">Best Card by Category</span>
      </div>

      <div className="best-card-list">
        {bestCards.map((result) => {
          const hasSub = result.subCategories && result.subCategories.length > 0;
          const isExpanded = !!expandedCats[result.category];
          const quota = result.quota;
          const rowEditKey = quota
            ? `${result.category}::${quota.cardId}::${quota.capGroup}::${quota.periodKey}`
            : '';
          const isEditingThis = Boolean(
            quota &&
            editingState?.key === rowEditKey &&
            editingState.periodKey === quota.periodKey,
          );
          const quotaPct = quota && quota.capAmount > 0
            ? Math.min(100, (quota.spentAmount / quota.capAmount) * 100)
            : 0;

          return (
            <div key={result.category} className="glass-card best-card-item" data-category-item={result.category}>
              <div
                data-category={result.category}
                className="best-card-row"
                onClick={() => {
                  if (hasSub) {
                    setExpandedCats(prev => ({ ...prev, [result.category]: !prev[result.category] }));
                  } else if (result.cardTemplateId) {
                    navigateToOwnedCard(result.cardTemplateId, result.userCardId);
                  }
                }}
                style={{ cursor: 'pointer' }}
              >
                <div className="best-card-category-cell">
                  {hasSub && (isExpanded ? <ChevronDown /> : <ChevronRight />)}
                  <span>{result.category}</span>
                </div>
                <div className="best-card-name-cell">{result.cardName}</div>
                <div
                  className="best-card-mult-cell"
                  onClick={(e) => {
                    if (hasSub && result.cardTemplateId) {
                      e.stopPropagation();
                      navigateToOwnedCard(result.cardTemplateId, result.userCardId);
                    }
                  }}
                >
                  <div className="text-lg font-black text-gold">{result.multiplier}x</div>
                </div>
              </div>

              {(result.cappedBypass || quota) && (
                <div
                  className="best-card-quota-strip"
                  onClick={e => e.stopPropagation()}
                >
                  {result.cappedBypass && (
                    <div className="best-card-bypass-note" data-testid="capped-bypass-note">
                      Cap full on {result.cappedBypass.cardName} — showing next best
                    </div>
                  )}

                  {quota && (
                    <div className="best-card-quota-bar" data-testid="best-card-quota-bar">
                      <div className="best-card-quota-info">
                        <span className="best-card-quota-label">
                          {quota.periodLabel}: {formatCurrency(quota.spentAmount)} / {formatCurrency(quota.capAmount)}
                        </span>
                        <div className="best-card-quota-meter" aria-hidden="true">
                          <div className="best-card-quota-meter-fill" style={{ width: `${quotaPct}%` }} />
                        </div>
                      </div>

                      {isEditingThis ? (
                        <div className="best-card-quota-inline-edit">
                          <input
                            type="number"
                            min="0"
                            step="1"
                            className="form-input best-card-quota-input"
                            aria-label={`Edit spend for ${result.category}`}
                            data-testid="inline-quota-input"
                            value={editingState?.value ?? ''}
                            onChange={e => setEditingState(prev => (prev ? { ...prev, value: e.target.value } : null))}
                            onKeyDown={e => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleSaveInlineSpend(quota);
                              } else if (e.key === 'Escape') {
                                setEditingState(null);
                              }
                            }}
                            autoFocus
                          />
                          <button
                            type="button"
                            className="best-card-quota-btn best-card-quota-btn-primary"
                            data-testid="inline-quota-save"
                            onClick={() => void handleSaveInlineSpend(quota)}
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            className="best-card-quota-btn"
                            onClick={() => setEditingState(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="best-card-quota-actions">
                          <button
                            type="button"
                            className="best-card-quota-btn"
                            data-testid="inline-quota-edit"
                            onClick={() => {
                              setEditingState({
                                key: rowEditKey,
                                periodKey: quota.periodKey,
                                value: String(quota.spentAmount),
                              });
                            }}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="best-card-quota-btn best-card-quota-btn-warn"
                            data-testid="inline-quota-mark-full"
                            onClick={() => void handleMarkFull(quota)}
                          >
                            Mark full
                          </button>
                          {quota.spentAmount > 0 && (
                            <button
                              type="button"
                              className="best-card-quota-btn"
                              data-testid="inline-quota-reset"
                              onClick={() => void handleResetQuota(quota)}
                            >
                              Reset
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {hasSub && isExpanded && (
                <div className="best-card-sublist">
                  {result.subCategories!.map(subResult => (
                    <div
                      key={subResult.category}
                      data-category={subResult.category}
                      className="best-card-row best-card-subrow"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (subResult.cardTemplateId) {
                          navigateToOwnedCard(subResult.cardTemplateId, subResult.userCardId);
                        }
                      }}
                      style={{ cursor: subResult.cardTemplateId ? 'pointer' : 'default' }}
                    >
                      <div className="best-card-subcategory-cell">
                        <div className="best-card-sub-dash"></div>
                        <span>{subResult.category}</span>
                      </div>
                      <div className="text-xs text-secondary font-medium">{subResult.cardName}</div>
                      <div className="best-card-mult-cell">
                        <div className="text-base font-black text-gold">{subResult.multiplier}x</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {quarterlyTerms.length > 0 && (
        <div className="quarterly-terms" data-testid="quarterly-recommendation-terms">
          {quarterlyTerms.map(terms => <div key={terms}>Quarterly bonus: {terms}</div>)}
        </div>
      )}

      <div className="glass-card best-card-smart-note">
        <p>
          <span className="text-gold font-bold">Smart Analysis:</span> We suggest your active card with the highest available multiplier, automatically skipping capped pools once full.
        </p>
      </div>
    </div>
  );
}
