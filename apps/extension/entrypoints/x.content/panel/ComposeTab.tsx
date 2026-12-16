import { useEffect, useMemo, useRef, useState } from 'react';
import { BakCard, PRESETS, PRESET_NAMES, THUMBS, presetUrl, type Preset } from '@jebi/ui';
import { initialParamValue, pickerOptions, runnerInputsText, type BlockInfo, type CallGetResponse, type ParamField } from '@jebi/core';
import { api, apiError, isBackgroundError } from '../../../utils/messages';
import { chainName, GIWA_ID, shortAddress } from '../../../utils/chains';
import {
  buildCreateBody, earningLines, fieldHint, onchainText, MAX_LABEL, MAX_STAGES, MAX_TITLE, POINTS, previewSummaries, quickStarts,
  stageErrorOf, stageNotes, toComposerBlock, validateDraft, type ComposerBlock, type DraftErrors, type StageDraft,
  signedCreateRequest,
} from '../../../utils/compose';
import { API_BASE, SITE } from '../config';
import { connectWallet, signTypedData, useWallet } from '../wallet';
import { Callout, Select, SkeletonRows, toast } from '../ui/kit';
import { useIcon } from '../icons';
import { PostButton } from './CardsTab';
import { CopyButton, Field, WalletPrompt } from './common';

interface Created {
  duplicate?: boolean; shortId: string; url: string; awarded: number; title: string }

const CATEGORY_LABELS: Record<string, string> = {
  transfer: 'Transfer', mint: 'Mint', swap: 'Swap', bridge: 'Bridge', stake: 'Stake',
  identity: 'Identity', attest: 'Attest', other: 'Other',
};

export interface ComposeTabProps {
  onPublished?: (shortId: string) => void;
  /** Opened from a tweet: the success step leads with "Reply with this card". */
  onReply?: (url: string, title: string) => void;
  /** Opened from a tweet: offers a one-tap "Tip jar for @author" quick start. */
  tipJar?: { handle: string; address: `0x${string}` | null };
}

/** Block rows shown before "Show all". */
const FIRST_BLOCKS = 6;

export function ComposeTab({ onPublished, onReply, tipJar }: ComposeTabProps) {
  const wallet = useWallet();
  const address = wallet.status === 'connected' ? wallet.account : null;

  const [all, setAll] = useState<ComposerBlock[]>([]);
  const [results, setResults] = useState<ComposerBlock[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [project, setProject] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [step, setStep] = useState<1 | 2>(1);
  const [stages, setStages] = useState<StageDraft[]>([]);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  // The card picture: a JEBI preset, or null for the default (the photograph follows the call type).
  const [picture, setPicture] = useState<Preset | null>(null);
  const icon = picture ? presetUrl(API_BASE, picture) : '';
  const [errors, setErrors] = useState<DraftErrors>({});
  const [apiErr, setApiErr] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [created, setCreated] = useState<Created | null>(null);
  const seq = useRef(0);
  const previewIcon = useIcon(icon.trim() || SITE.defaultIcon);
  const formRef = useRef<HTMLFormElement>(null);

  const byId = useMemo(() => new Map(all.map((b) => [b.id, b])), [all]);
  const stageBlocks = stages.map((s) => byId.get(s.blockId)).filter((b): b is ComposerBlock => !!b);
  const presets = useMemo(() => quickStarts(all), [all]);

  useEffect(() => {
    void api<{ blocks: BlockInfo[] }>('GET', '/api/registry').then((res) => {
      if (isBackgroundError(res)) return setLoadError(res.error);
      if (!res.ok) return setLoadError(apiError(res));
      setAll(res.body.blocks.map(toComposerBlock));
    });
  }, []);

  // Search runs on the server (GET /api/registry?q=), the same matcher the site uses.
  useEffect(() => {
    const query = q.trim();
    if (!query) {
      setResults(null);
      return;
    }
    const mine = ++seq.current;
    const t = setTimeout(async () => {
      const res = await api<{ blocks: BlockInfo[] }>('GET', `/api/registry?q=${encodeURIComponent(query)}`);
      if (mine !== seq.current || isBackgroundError(res) || !res.ok) return;
      setResults(res.body.blocks.map(toComposerBlock));
    }, 200);
    return () => clearTimeout(t);
  }, [q]);

  const uid = useRef(0);
  const newStage = (blockId: string, initial: Record<string, string> = {}): StageDraft => {
    const params: Record<string, string> = {};
    for (const f of byId.get(blockId)?.creatorParams ?? []) params[f.name] = initial[f.name] ?? initialParamValue(f);
    uid.current += 1;
    return { uid: uid.current, blockId, label: '', params };
  };
  const addBlock = (id: string) => setStages((prev) => (prev.length >= MAX_STAGES ? prev : [...prev, newStage(id)]));
  const applyPreset = (ids: string[]) => {
    setStages(ids.slice(0, MAX_STAGES).map((id) => newStage(id)));
    setErrors({});
  };
  const [tipAddress, setTipAddress] = useState('');
  const tipTarget = tipJar?.address ?? (/^0x[0-9a-fA-F]{40}$/.test(tipAddress.trim()) ? tipAddress.trim() : null);
  const applyTipJar = () => {
    if (!tipJar || !tipTarget || !byId.has('jebi.eth.transfer')) return;
    setStages([newStage('jebi.eth.transfer', { recipient: tipTarget })]);
    setTitle(`Tip jar for @${tipJar.handle}`);
    setDescription(`Send @${tipJar.handle} a little ETH on GIWA, in one tap.`);
    setErrors({});
    setStep(2);
  };
  const move = (id: number, d: number) =>
    setStages((prev) => {
      const i = prev.findIndex((s) => s.uid === id);
      const j = i + d;
      if (i < 0 || j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  const remove = (id: number) => setStages((prev) => prev.filter((s) => s.uid !== id));
  const clearError = (key: string) =>
    setErrors((e) => {
      if (!(key in e)) return e;
      const rest = { ...e };
      delete rest[key];
      return rest;
    });
  const setParam = (id: number, name: string, value: string) => {
    setStages((prev) => prev.map((s) => (s.uid === id ? { ...s, params: { ...s.params, [name]: value } } : s)));
    clearError(`s${id}.${name}`);
    clearError(`s${id}.__api`);
  };

  const draft = { title, description, icon, stages };

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    setApiErr(null);
    const e = validateDraft(draft, byId);
    setErrors(e);
    if (Object.keys(e).length) {
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>("[aria-invalid='true']")?.focus());
      return;
    }
    if (!address) {
      setApiErr('Connect a wallet first: it becomes the card creator and receives points and commission.');
      return;
    }
    setSubmitting(true);
    // Sign to publish. No gas. (web audit C-2: the API refuses unsigned cards.)
    const signed = signedCreateRequest(buildCreateBody(draft, byId, address, SITE.defaultIcon), Math.floor(Date.now() / 1000));
    let signature: `0x${string}`;
    try {
      signature = await signTypedData(address, signed.json, GIWA_ID);
    } catch {
      setSubmitting(false);
      return setApiErr('Sign to publish. No gas. The card was not published because the wallet did not sign.');
    }
    const res = await api<{ shortId: string; url: string; points?: { awarded: number; onFirstRun?: number; duplicate?: boolean } }>(
      'POST', '/api/blinks', signed.body(signature),
    );
    setSubmitting(false);
    if (isBackgroundError(res)) return setApiErr(res.error);
    if (!res.ok) {
      const msg = apiError(res);
      const at = stageErrorOf(msg);
      if (at && stages[at.stage]) {
        setErrors({ [`s${stages[at.stage].uid}.__api`]: at.message });
        setApiErr(`Stage ${at.stage + 1}: ${at.message}`);
      } else setApiErr(msg);
      return;
    }
    setCreated({
      shortId: res.body.shortId, url: SITE.card(res.body.shortId), awarded: res.body.points?.onFirstRun ?? POINTS.create, duplicate: !!res.body.points?.duplicate, title: title.trim(),
    });
    onPublished?.(res.body.shortId);
    toast({ tone: 'success', title: 'Card published', body: SITE.card(res.body.shortId) });
  }

  function reset() {
    setCreated(null);
    setStages([]);
    setTitle('');
    setDescription('');
    setPicture(null);
    setErrors({});
    setApiErr(null);
    setStep(1);
  }

  const earnings = earningLines(stageBlocks);
  const earnBox = (
    <div className="jx-box" data-testid="compose-earnings">
      <p className="jx-h">What you earn</p>
      <ul className="jx-earn">
        <li><span className="jx-points">+{POINTS.create} MOI</span> when someone else first runs it (once per distinct card, a few a day).</li>
        <li><span className="jx-points">+{POINTS.creatorExecute} MOI</span> each time someone else runs it.</li>
        {earnings.map((line) => <li key={line}>{line}</li>)}
      </ul>
    </div>
  );

  if (created) {
    return (
      <div data-testid="compose-success">
        <p className="jx-h" style={{ fontSize: 17, fontWeight: 500, margin: '2px 0 6px' }}>Your card is live. Share it.</p>
        <p className="jx-small jx-muted" style={{ margin: '0 0 12px' }}>On X, the link unfurls into the card for people with the JEBI extension and opens the card page for everyone else.</p>
        <p className="jx-url" data-testid="created-url">{created.url}</p>
        <div className="jx-row jx-row--wrap" style={{ marginTop: 10 }}>
          {onReply && (
            <button type="button" className="jx-btn jx-btn--primary" data-testid="reply-with-created" onClick={() => onReply(created.url, created.title)}>
              Reply with this card
            </button>
          )}
          <PostButton url={created.url} title={created.title} label="Post to X" className={onReply ? 'jx-btn' : 'jx-btn jx-btn--primary'} />
          <CopyButton value={created.url} className="jx-btn" />
          <a className="jx-btn jx-btn--ghost" href={created.url} target="_blank" rel="noopener noreferrer">Open card</a>
        </div>
        <div className="jx-box" style={{ marginTop: 14 }}>
          <ul className="jx-earn">
            {created.duplicate || created.awarded === 0 ? (
              <li data-testid="no-create-bonus">No creation bonus: you already have a card that does the same thing.</li>
            ) : (
              <li><span className="jx-points">+{created.awarded} MOI</span> when someone else first runs it.</li>
            )}
            <li><span className="jx-points">+{POINTS.creatorExecute} MOI</span> more every time someone else runs it.</li>
            {earnings.map((l) => <li key={l}>{l}</li>)}
          </ul>
        </div>
        <div className="jx-row" style={{ marginTop: 12 }}>
          <button type="button" className="jx-link" onClick={reset}>Compose another</button>
        </div>
      </div>
    );
  }

  if (loadError) return <Callout tone="danger" title="Could not load the block registry">{loadError}</Callout>;

  const list = results ?? all;
  const byCategory = category ? list.filter((b) => b.category === category) : list;
  const matching = project ? byCategory.filter((b) => b.project.id === project) : byCategory;
  // The first six rows; "Show all" lists the rest (the panel itself scrolls).
  const capped = !showAll && matching.length > FIRST_BLOCKS;
  const shown = capped ? matching.slice(0, FIRST_BLOCKS) : matching;
  const categories = [...new Set(all.map((b) => b.category))];
  const projects = [...new Map(all.map((b) => [b.project.id, b.project.name.split(/\s+/)[0] || b.project.name])).entries()]
    .map(([id, label]) => ({ id, label, count: byCategory.filter((b) => b.project.id === id).length }));
  const stageList = (
    <div className="jx-box" data-testid="compose-stages">
      <div className="jx-row">
        <p className="jx-h jx-grow" style={{ margin: 0 }}>Your card</p>
        <span className="jx-small jx-muted">{stages.length}/{MAX_STAGES} stages</span>
      </div>
      {stages.length === 0 ? (
        <p className="jx-small jx-muted" style={{ margin: '6px 0 0' }}>Add a block below, or use a quick start. One block is a call; several in a row are a chain call.</p>
      ) : (
        <ol className="jx-stages">
          {stages.map((s, i) => {
            const b = byId.get(s.blockId);
            const prev = i > 0 ? byId.get(stages[i - 1].blockId) : undefined;
            if (!b) return null;
            return (
              <li key={s.uid} className="jx-stage">
                <span className="jx-stage__n">{i + 1}</span>
                <span className="jx-grow">
                  <span style={{ display: 'block', fontWeight: 600, fontSize: 13 }}>{b.name}</span>
                  <span className="jx-small jx-muted">
                    {b.project.name} · {chainName(b.chainId)}{prev && prev.chainId !== b.chainId ? ' · waits for bridged funds' : ''}
                  </span>
                </span>
                <button type="button" className="jx-icon-btn" onClick={() => move(s.uid, -1)} disabled={i === 0} aria-label={`Move ${b.name} up`}>↑</button>
                <button type="button" className="jx-icon-btn" onClick={() => move(s.uid, 1)} disabled={i === stages.length - 1} aria-label={`Move ${b.name} down`}>↓</button>
                <button type="button" className="jx-btn jx-btn--ghost jx-btn--sm" onClick={() => remove(s.uid)} aria-label={`Remove ${b.name}`}>Remove</button>
              </li>
            );
          })}
        </ol>
      )}
      {errors.stages && <p className="jx-msg jx-msg--err" role="alert">{errors.stages}</p>}
    </div>
  );

  if (step === 1) {
    return (
      <div>
        {tipJar && byId.has('jebi.eth.transfer') && (
          <div className="jx-section jx-box" data-testid="tipjar-quickstart">
            <p className="jx-h">Tip jar for @{tipJar.handle}</p>
            {tipJar.address ? (
              <p className="jx-small jx-muted" style={{ margin: '0 0 8px' }}>
                @{tipJar.handle} has a .jebi name ({shortAddress(tipJar.address)}). One tap makes a card that sends them ETH.
              </p>
            ) : (
              <Field id="jx-tip-addr" label={`@${tipJar.handle}'s address`} hint="No .jebi name found for this handle. Paste their wallet address.">
                <input id="jx-tip-addr" className="jx-input jx-mono" value={tipAddress} placeholder="0x…" autoComplete="off" spellCheck={false}
                  onChange={(e) => setTipAddress(e.target.value)} />
              </Field>
            )}
            <button type="button" className="jx-btn jx-btn--primary" disabled={!tipTarget} onClick={applyTipJar} style={{ marginTop: 8 }}>
              Tip jar for @{tipJar.handle}
            </button>
          </div>
        )}
        {presets.length > 0 && (
          <div className="jx-section">
            <p className="jx-h">Quick start</p>
            <div className="jx-presets">
              {presets.map((p) => (
                <button key={p.name} type="button" className="jx-preset" onClick={() => applyPreset(p.ids)}>
                  <strong>{p.name}</strong>
                  {p.body}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="jx-section">{stageList}</div>
        {stages.length > 0 && (
          <div className="jx-row" style={{ justifyContent: 'flex-end', marginTop: 10 }}>
            <button type="button" className="jx-btn jx-btn--primary" onClick={() => setStep(2)} data-testid="to-step-2">
              Continue: fill in details
            </button>
          </div>
        )}
        <div className="jx-section">
          <div className="jx-row" style={{ alignItems: 'stretch' }}>
            <label className="jx-sr" htmlFor="jx-block-q">Search blocks</label>
            <input
              id="jx-block-q"
              className="jx-input jx-grow"
              type="search"
              placeholder="Search blocks"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              autoComplete="off"
            />
            <div style={{ width: 132, flex: 'none' }}>
              <Select id="jx-block-cat" label="Category" value={category} onChange={setCategory}
                options={[{ value: '', label: 'All' }, ...categories.map((c) => ({ value: c, label: CATEGORY_LABELS[c] ?? c }))]} />
            </div>
          </div>
          {all.length > 0 && (
            <div className="jx-filters" role="group" aria-label="Filter by project" data-testid="project-chips">
              <button type="button" className="jx-filter" aria-pressed={project === ''} onClick={() => setProject('')}>
                All <span>{byCategory.length}</span>
              </button>
              {projects.map((p) => (
                <button key={p.id} type="button" className="jx-filter" aria-pressed={project === p.id}
                  disabled={p.count === 0 && project !== p.id} onClick={() => setProject(project === p.id ? '' : p.id)}>
                  {p.label} <span>{p.count}</span>
                </button>
              ))}
            </div>
          )}
          <p className="jx-msg" aria-live="polite" style={{ margin: '8px 2px 10px' }}>
            {!all.length ? 'Loading blocks…' : capped ? `${shown.length} of ${matching.length} blocks` : `${matching.length} ${matching.length === 1 ? 'block' : 'blocks'}`}
          </p>
          {!all.length && <SkeletonRows count={4} />}
          <ul className="jx-list jx-list--blocks" data-testid="block-list" id="jx-block-list">
            {shown.map((b) => {
              const count = stages.filter((s) => s.blockId === b.id).length;
              const onchain = onchainText(b.onchain);
              return (
                <li key={b.id} className="jx-item jx-block">
                  <div className="jx-grow">
                    <p className="jx-item__title">{b.name}</p>
                    <p className="jx-block__desc" title={b.description}>{b.description}</p>
                    <p className="jx-block__meta">
                      <span className={b.project.verified ? 'jx-chip--ok' : 'jx-chip--warn'}>
                        {b.project.name}{b.project.verified ? ' · verified' : ' · not in registry'}
                      </span>
                      {' · '}{CATEGORY_LABELS[b.category] ?? b.category}
                      {' · '}{chainName(b.chainId)}
                      {b.routed && ' · Commission'}
                      {b.referral && ' · You are the referrer'}
                      {b.gated && ' · Needs Dojang'}
                      {b.needsApproval && ' · Token approval'}
                    </p>
                    {onchain && (
                      <p className="jx-block__meta" data-testid="onchain-mark" data-good={onchain.good ? 'true' : 'false'}>
                        {onchain.text}
                      </p>
                    )}
                  </div>
                  <div>
                    <button
                      type="button"
                      className="jx-btn jx-btn--sm jx-block__add"
                      onClick={() => addBlock(b.id)}
                      disabled={stages.length >= MAX_STAGES || !byId.has(b.id)}
                      aria-label={`Add ${b.name}`}
                    >
                      {count > 0 ? `Add again (${count})` : 'Add'}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          {matching.length > FIRST_BLOCKS && (
            <button type="button" className="jx-btn jx-btn--sm" style={{ marginTop: 10 }} aria-expanded={showAll}
              aria-controls="jx-block-list" data-testid="show-all-blocks" onClick={() => setShowAll((v) => !v)}>
              {showAll ? 'Show fewer' : `Show all ${matching.length} blocks`}
            </button>
          )}
        </div>
      </div>
    );
  }

  // ---- step 2 -------------------------------------------------------------------------
  const summaries = previewSummaries(stages, byId);
  const first = stageBlocks[0];
  const previewLabel = summaries.length > 1 ? `Stage 1/${summaries.length} — ${summaries[0]?.label}` : summaries[0]?.label ?? '';
  const dojang = { verified: false, source: null };
  const preview: CallGetResponse | null = first
    ? {
      icon: previewIcon,
      title: title.trim() || 'Your card title',
      description: description.trim() || 'A one-line description of what this card does.',
      label: previewLabel,
      links: { calls: [{ href: '#', label: previewLabel, parameters: first.userParams.map((f) => ({ name: f.name, label: f.label, required: f.required })) }] },
      creator: { address: (address ?? '0x0000000000000000000000000000000000000000') as `0x${string}`, dojang },
      stages: summaries,
      stage: 0,
      chainId: first.chainId,
      trust: { dojang, blocksVerified: summaries.every((s) => s.projectVerified) },
      ...(first.routed ? { commission: { bps: 100, router: '0x3842B4065D9aE77EC5A79Cd6A0B9437165BeE947' as const } } : {}),
    }
    : null;

  return (
    <form ref={formRef} onSubmit={submit} noValidate>
      <button type="button" className="jx-btn jx-btn--ghost jx-btn--sm" onClick={() => setStep(1)} style={{ marginBottom: 10 }}>
        ← Back to blocks
      </button>
      {stages.map((s, i) => {
        const b = byId.get(s.blockId);
        if (!b) return null;
        const err = errors[`s${s.uid}.__api`];
        return (
          <fieldset key={s.uid} className="jx-box" style={{ margin: '0 0 10px', minWidth: 0 }}>
            <legend className="jx-sr">Stage {i + 1}: {b.name}</legend>
            <p className="jx-small jx-muted" style={{ margin: 0 }}>Stage {i + 1} of {stages.length}</p>
            <p className="jx-h" style={{ margin: '2px 0' }}>{b.name}</p>
            <p className="jx-small jx-muted" style={{ margin: 0 }}>{b.project.name} · {chainName(b.chainId)}</p>
            {stageNotes(b, stageBlocks[i - 1]).map((n) => (
              <div key={n.text} style={{ marginTop: 8 }}><Callout tone={n.tone === 'earn' ? 'success' : 'neutral'} role="note">{n.text}</Callout></div>
            ))}
            <div style={{ marginTop: 10 }}>
              {b.creatorParams.length === 0 && (
                <p className="jx-small jx-muted" style={{ margin: '0 0 10px' }}>
                  Nothing to fill in. Runners {runnerInputsText(b.userParams)}.
                </p>
              )}
              {b.creatorParams.map((f) => (
                <ParamInput
                  key={f.name}
                  id={`jx-s${s.uid}-${f.name}`}
                  field={f}
                  value={s.params[f.name] ?? ''}
                  error={errors[`s${s.uid}.${f.name}`]}
                  onChange={(v) => setParam(s.uid, f.name, v)}
                  myAddress={address}
                />
              ))}
              <Field id={`jx-s${s.uid}-label`} label="Button label" optional hint={`Defaults to “${b.label}”.`} error={errors[`s${s.uid}.label`]}>
                <input
                  id={`jx-s${s.uid}-label`}
                  className="jx-input"
                  value={s.label}
                  maxLength={MAX_LABEL}
                  aria-invalid={!!errors[`s${s.uid}.label`]}
                  onChange={(e) => {
                    const v = e.target.value;
                    setStages((prev) => prev.map((x) => (x.uid === s.uid ? { ...x, label: v } : x)));
                    clearError(`s${s.uid}.label`);
                  }}
                />
              </Field>
              {err && <p className="jx-msg jx-msg--err" role="alert">{err}</p>}
            </div>
          </fieldset>
        );
      })}

      <fieldset className="jx-box" style={{ margin: '0 0 10px', minWidth: 0 }}>
        <legend className="jx-sr">Card details</legend>
        <p className="jx-h">Card details</p>
        <Field id="jx-title" label="Title" error={errors.title}>
          <input id="jx-title" className="jx-input" value={title} maxLength={MAX_TITLE} placeholder="Bridge in and buy my token"
            aria-invalid={!!errors.title} onChange={(e) => { setTitle(e.target.value); clearError('title'); }} />
        </Field>
        <Field id="jx-desc" label="Description" error={errors.description}>
          <textarea id="jx-desc" className="jx-textarea" rows={2} value={description} placeholder="One tap: ETH from Sepolia to GIWA, then into the token."
            aria-invalid={!!errors.description} onChange={(e) => { setDescription(e.target.value); clearError('description'); }} />
        </Field>
        <PicturePresets value={picture} onChange={(p) => { setPicture(p); clearError('icon'); }} error={errors.icon} />
      </fieldset>

      <div className="jx-box" style={{ marginBottom: 10 }}>
        <p className="jx-h">Creator</p>
        {address ? (
          <p className="jx-small" style={{ margin: 0 }}>
            Publishing as <span className="jx-mono">{shortAddress(address)}</span>. Points and commission go to this wallet.
          </p>
        ) : (
          <WalletPrompt reason="Connect the wallet that should receive points and commission." />
        )}
      </div>

      {earnBox}

      {preview && (
        <div className="jx-section">
          <p className="jx-h">Live preview</p>
          <BakCard meta={preview} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} preview showStages showTrust showCommission />
        </div>
      )}

      {apiErr && <div style={{ marginTop: 12 }}><Callout tone="danger" title="The card was not published" testId="api-error">{apiErr}</Callout></div>}
      {Object.keys(errors).length > 0 && !apiErr && (
        <p className="jx-msg jx-msg--err" role="alert">Fix the highlighted fields to publish.</p>
      )}
      <div style={{ marginTop: 12 }}>
        <button type="submit" className="jx-btn jx-btn--primary jx-btn--block" disabled={submitting} data-testid="publish">
          {submitting ? 'Publishing…' : address ? 'Publish card' : 'Connect a wallet to publish'}
        </button>
      </div>
    </form>
  );
}

function ParamInput({ id, field: f, value, error, onChange, myAddress }: {
  id: string; field: ParamField; value: string; error?: string; onChange: (v: string) => void; myAddress?: string | null;
}) {
  const optional = f.default !== undefined;
  const picks = pickerOptions(f);
  if (picks) {
    // A closed list (an Ammora curve): a picker, never a free address or "Use my wallet".
    return (
      <Field id={id} label={f.label} optional={optional} error={error} hint={fieldHint(f)}>
        <Select id={id} value={value} onChange={onChange} invalid={!!error} describedBy={`${id}-msg`} options={picks} />
      </Field>
    );
  }
  if (f.kind === 'bool') {
    return (
      <Field id={id} label={f.label} optional={optional} error={error} hint={fieldHint(f)}>
        <Select id={id} value={value} onChange={onChange} invalid={!!error} describedBy={`${id}-msg`}
          options={[{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }]} />
      </Field>
    );
  }
  const mono = f.kind === 'address' || f.kind === 'hex';
  return (
    <Field id={id} label={f.label} optional={optional} error={error} hint={fieldHint(f)}>
      <div className="jx-row">
        <input
          id={id}
          className={`jx-input${mono ? ' jx-mono' : ''}`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={f.placeholder ?? (f.kind === 'address' ? '0x…' : f.kind === 'amount' ? '0.01' : f.default ?? '')}
          inputMode={f.kind === 'amount' ? 'decimal' : f.kind === 'integer' ? 'numeric' : undefined}
          maxLength={f.kind === 'string' ? f.maxLength : undefined}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={!!error}
          aria-describedby={`${id}-msg`}
        />
        {f.kind === 'address' && (
          <button
            type="button"
            className="jx-btn jx-btn--sm"
            onClick={async () => {
              // Not connected yet: this press connects, then fills the field.
              const account = myAddress ?? (await connectWallet().catch(() => null));
              if (account) onChange(account);
            }}
          >
            Use my wallet
          </button>
        )}
      </div>
    </Field>
  );
}

/**
 * The card picture, as on the site: the default (the call type's own photograph) or one of the JEBI
 * house photographs. Native radios, so arrow keys move the choice. Uploads stay on the site.
 */
export function PicturePresets({ value, onChange, error }: { value: Preset | null; onChange: (p: Preset | null) => void; error?: string }) {
  const options: Array<{ key: string; preset: Preset | null; name: string }> = [
    { key: 'default', preset: null, name: 'Default' },
    ...PRESETS.map((p) => ({ key: p, preset: p, name: PRESET_NAMES[p] })),
  ];
  return (
    <fieldset className="jx-field jx-pics-field" data-testid="picture-presets">
      <legend className="jx-label">Picture <span>(optional)</span></legend>
      <div className="jx-pics" role="presentation">
        {options.map((o) => (
          <label key={o.key} className="jx-pic" title={o.name}>
            <input type="radio" name="jx-picture" className="jx-sr" checked={value === o.preset} onChange={() => onChange(o.preset)} aria-label={o.preset ? o.name : 'Default: the photograph for this kind of call'} />
            {o.preset
              ? <img src={THUMBS[o.preset]} alt="" draggable={false} />
              : <span className="jx-pic__default">Default</span>}
          </label>
        ))}
      </div>
      <p className={error ? 'jx-msg jx-msg--err' : 'jx-msg'} role={error ? 'alert' : undefined}>
        {error ?? (value ? `${PRESET_NAMES[value]}. To use your own picture, compose on the site.` : 'The photograph for this kind of call. To use your own picture, compose on the site.')}
      </p>
    </fieldset>
  );
}
