import '../styles/main.css';
import { mountSiteChrome } from '../components/layout';
import { getPaddleConfig, isPaddleConfigured } from '../config/paddle';
import { PLANS, SITE, type PaidPlanId, type PlanSpec } from '../config/site';
import { trackEvent } from '../services/analytics';
import {
  computeDiscountedPriceDisplay,
  loadActivePromo,
  renderSafeInlineMarkdown,
  type ActivePromoConfig
} from '../services/discounts';
import {
  fetchLocalizedPrices,
  getPendingClaimToken,
  onCheckoutCompleted,
  onCheckoutError,
  openPlanCheckout,
  type LocalizedPriceMap
} from '../services/paddleClient';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isPaidPlan(id: PlanSpec['id']): id is PaidPlanId {
  return id === 'pro' || id === 'power';
}

function renderPlanCard(plan: PlanSpec, highlightedPlan: string | null): string {
  const classes = ['pricing-card'];
  if (plan.featured) classes.push('featured');
  if (highlightedPlan === plan.id) classes.push('highlighted');

  const badgeHtml = plan.badge
    ? `<span class="badge badge-accent pricing-badge">${plan.badge}</span>`
    : '';

  const featuresHtml = plan.features
    .map(f => `<li><span class="check" aria-hidden="true">✓</span><span>${f}</span></li>`)
    .join('');

  const ctaHtml = isPaidPlan(plan.id)
    ? `<button type="button" class="btn ${plan.featured ? 'btn-primary' : 'btn-secondary'} btn-lg btn-block" data-checkout-plan="${plan.id}">${plan.ctaLabel}</button>`
    : `<a class="btn btn-secondary btn-lg btn-block" href="${SITE.agentDocsUrl}" target="_blank" rel="noopener noreferrer">${plan.ctaLabel} ↗</a>`;

  return `
    <article class="${classes.join(' ')}" data-plan-card="${plan.id}">
      ${badgeHtml}
      <div class="pricing-tier">${plan.name}</div>
      <p class="pricing-subtitle">${plan.tagline}</p>
      <div class="pricing-price-row">
        <span class="pricing-amount-original" data-price-original="${plan.id}" hidden></span>
        <span class="pricing-amount" data-price-amount="${plan.id}">${plan.fallbackPrice}</span>
        <span class="pricing-cadence">${plan.cadence}</span>
      </div>
      <div class="pricing-tax-note" data-price-tax="${plan.id}">
        ${isPaidPlan(plan.id) ? 'USD base price · localized at checkout' : 'No credit card required'}
      </div>
      <div class="pricing-allowance">${plan.allowance}<span class="pricing-estimate">${plan.estimatedUsage}</span></div>
      <ul class="pricing-features">${featuresHtml}</ul>
      ${ctaHtml}
    </article>
  `;
}

function setStatusBanner(
  kind: 'info' | 'amber' | 'danger' | 'emerald',
  html: string
): void {
  const el = document.querySelector<HTMLElement>('[data-pricing-status]');
  if (!el) return;
  const clsMap = {
    info: 'callout',
    amber: 'callout callout-amber',
    danger: 'callout callout-danger',
    emerald: 'callout callout-emerald'
  };
  el.className = clsMap[kind];
  el.innerHTML = html;
  el.hidden = false;
  if (kind === 'danger') {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

function renderDisplayedPrices(
  basePrices: Record<PaidPlanId, string>,
  taxLabels: Partial<Record<PaidPlanId, string>>,
  promo: ActivePromoConfig | null
): void {
  for (const planId of ['pro', 'power'] as const) {
    const basePrice = basePrices[planId];
    const amountEl = document.querySelector<HTMLElement>(`[data-price-amount="${planId}"]`);
    const originalEl = document.querySelector<HTMLElement>(`[data-price-original="${planId}"]`);
    const taxEl = document.querySelector<HTMLElement>(`[data-price-tax="${planId}"]`);

    if (taxEl && taxLabels[planId]) {
      taxEl.textContent = taxLabels[planId]!;
    }

    if (!amountEl) continue;

    const discounted = promo ? computeDiscountedPriceDisplay(basePrice, promo.percentOff) : null;
    if (promo && discounted && originalEl) {
      originalEl.textContent = basePrice;
      originalEl.hidden = false;
      amountEl.classList.add('pricing-amount-discounted');
      amountEl.innerHTML = `${escapeHtml(discounted)}<sup class="pricing-asterisk" title="See offer details below">*</sup>`;
    } else {
      if (originalEl) {
        originalEl.textContent = '';
        originalEl.hidden = true;
      }
      amountEl.classList.remove('pricing-amount-discounted');
      amountEl.textContent = basePrice;
    }
  }
}

function renderPromoUi(promo: ActivePromoConfig | null): void {
  const bannerEl = document.querySelector<HTMLElement>('[data-promo-banner]');
  const footnoteEl = document.querySelector<HTMLElement>('[data-promo-footnote]');

  if (!promo) {
    if (bannerEl) bannerEl.hidden = true;
    if (footnoteEl) footnoteEl.hidden = true;
    return;
  }

  if (bannerEl) {
    const badgeHtml = promo.badge
      ? `<span class="badge badge-emerald">${escapeHtml(promo.badge)}</span>`
      : `<span class="badge badge-emerald">${promo.percentOff}% Off</span>`;

    bannerEl.innerHTML = `
      <div class="promo-banner-content">
        ${badgeHtml}
        <p class="promo-banner-text">${renderSafeInlineMarkdown(promo.bannerMarkdown)}</p>
      </div>
      <div class="promo-code-actions">
        <code class="promo-code-chip">${escapeHtml(promo.code)}</code>
        <button type="button" class="btn btn-secondary btn-sm" data-copy-promo-btn>
          Copy code
        </button>
      </div>
    `;
    bannerEl.hidden = false;

    const copyBtn = bannerEl.querySelector<HTMLButtonElement>('[data-copy-promo-btn]');
    copyBtn?.addEventListener('click', () => {
      void navigator.clipboard
        ?.writeText(promo.code)
        .then(() => {
          copyBtn.textContent = 'Copied!';
          window.setTimeout(() => {
            copyBtn.textContent = 'Copy code';
          }, 2000);
        })
        .catch(() => {
          copyBtn.textContent = promo.code;
        });
    });
  }

  if (footnoteEl && promo.footnoteMarkdown.trim()) {
    footnoteEl.innerHTML = renderSafeInlineMarkdown(promo.footnoteMarkdown);
    footnoteEl.hidden = false;
  }
}

async function initPricingPage(): Promise<void> {
  mountSiteChrome('pricing');

  const params = new URLSearchParams(window.location.search);
  const requestedPlan = params.get('plan')?.toLowerCase() ?? null;
  const prefillEmailParam = params.get('email')?.trim() ?? '';

  const grid = document.querySelector<HTMLElement>('[data-pricing-grid]');
  if (grid) {
    grid.innerHTML = PLANS.map(plan => renderPlanCard(plan, requestedPlan)).join('');
  }

  // Smoothly scroll to deep-linked plan immediately after render (before network calls)
  if (requestedPlan === 'pro' || requestedPlan === 'power') {
    const target = document.querySelector<HTMLElement>(`[data-plan-card="${requestedPlan}"]`);
    target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  const emailInput = document.querySelector<HTMLInputElement>('[data-checkout-email]');
  if (emailInput && prefillEmailParam) {
    emailInput.value = prefillEmailParam;
  }

  const basePrices: Record<PaidPlanId, string> = {
    pro: PLANS.find(p => p.id === 'pro')?.fallbackPrice ?? '$7',
    power: PLANS.find(p => p.id === 'power')?.fallbackPrice ?? '$11'
  };
  const taxLabels: Partial<Record<PaidPlanId, string>> = {};
  let activePromo: ActivePromoConfig | null = null;

  // Load active promo from /discounts.json
  activePromo = await loadActivePromo();
  renderPromoUi(activePromo);
  renderDisplayedPrices(basePrices, taxLabels, activePromo);

  const config = getPaddleConfig();
  const configured = isPaddleConfigured(config);

  if (configured && config.environment === 'sandbox') {
    setStatusBanner(
      'amber',
      `<div><strong>Sandbox Mode Active:</strong> Paddle checkout is running against your Paddle Sandbox environment. Use Paddle test cards to verify the full license-key delivery flow.</div>`
    );
  } else if (!configured) {
    setStatusBanner(
      'info',
      `<div><strong>Checkout Temporarily Unavailable:</strong> Online subscription checkout is currently being configured. You can still start the free trial or use BYOK inside Obsidian anytime.</div>`
    );
  }

  let lastOpenedPlan: PaidPlanId | 'unknown' = 'unknown';

  onCheckoutCompleted(() => {
    trackEvent('checkout_completed', { plan: lastOpenedPlan });
    setStatusBanner(
      'emerald',
      `<div><strong>Payment complete!</strong> Redirecting you to reveal your license key…</div>`
    );
    window.setTimeout(() => {
      const token = getPendingClaimToken();
      window.location.assign(token ? `/success/#claim=${token}` : '/success/');
    }, 1000);
  });

  onCheckoutError(message => {
    setStatusBanner(
      'danger',
      `<div><strong>Paddle checkout error:</strong> ${escapeHtml(message)}</div>`
    );
  });

  // Bind checkout buttons
  const buttons = document.querySelectorAll<HTMLButtonElement>('[data-checkout-plan]');
  for (const btn of buttons) {
    btn.addEventListener('click', () => {
      const planId = btn.dataset.checkoutPlan as PaidPlanId | undefined;
      if (!planId) return;

      lastOpenedPlan = planId;
      trackEvent('checkout_opened', { plan: planId });

      const originalText = btn.textContent ?? 'Subscribe';
      btn.disabled = true;
      btn.textContent = 'Opening checkout…';

      const email = emailInput?.value.trim() || undefined;
      const discountCode =
        activePromo && activePromo.autoApply !== false ? activePromo.code : undefined;

      void openPlanCheckout(planId, email, discountCode)
        .catch(err => {
          const message = err instanceof Error ? err.message : 'Unable to open checkout.';
          setStatusBanner(
            'danger',
            `<div><strong>Checkout unavailable:</strong> ${escapeHtml(message)}</div>`
          );
        })
        .finally(() => {
          btn.disabled = false;
          btn.textContent = originalText;
        });
    });
  }

  // Hydrate localized prices from Paddle.PricePreview
  if (configured) {
    try {
      const localized: LocalizedPriceMap = await fetchLocalizedPrices(config);
      for (const planId of ['pro', 'power'] as const) {
        const entry = localized[planId];
        if (!entry) continue;
        basePrices[planId] = entry.formattedTotal;
        taxLabels[planId] = entry.taxLabel;
      }
      renderDisplayedPrices(basePrices, taxLabels, activePromo);
    } catch (err) {
      console.warn('[FCR Paddle] PricePreview fallback to USD:', err);
    }
  }
}

void initPricingPage();
