import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { BakCard } from '../src/BakCard';

const meta = {
  icon: 'https://x.test/i.png', title: 'Send me ETH', description: 'demo card', label: 'Send',
  links: { calls: [{ href: '/api/calls/x?amount={amount}', label: 'Send',
    parameters: [{ name: 'amount', label: 'Amount (ETH)', required: true }] }] },
  creator: { address: '0x1111111111111111111111111111111111111111' as const,
    dojang: { verified: true, source: 'upbit' as const } },
};

describe('BakCard', () => {
  it('renders metadata and seal badge', () => {
    render(<BakCard meta={meta} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} />);
    expect(screen.getByText('Send me ETH')).toBeTruthy();
    expect(screen.getByTestId('dojang-badge')).toBeTruthy();
  });

  it('renders description and the creator icon in the meta line', () => {
    render(<BakCard meta={meta} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} />);
    expect(screen.getByText('demo card')).toBeTruthy();
    const img = screen.getByTestId('bak-icon') as HTMLImageElement;
    expect(img.src).toBe(meta.icon);
  });

  it('does not repeat the default JEBI mark as a creator icon', () => {
    const m = { ...meta, icon: 'https://jebi.test/card-icon.png' };
    render(<BakCard meta={m} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} />);
    expect(screen.queryByTestId('bak-icon')).toBeNull();
  });

  it('renders a demo-sourced verification exactly like any other: Dojang verified, no DEMO chip', () => {
    const m = { ...meta, creator: { ...meta.creator, dojang: { verified: true, source: 'demo' as const } } };
    render(<BakCard meta={m} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} />);
    expect(screen.getByTestId('dojang-badge').textContent).toBe('Dojang verified');
    expect(screen.queryByText(/demo/i, { selector: '.jebi-bak__badge *' })).toBeNull();
  });

  it('shows JEBI Partner next to Dojang when the creator is a partner, and nothing when not', () => {
    const m = { ...meta, creator: { ...meta.creator, partner: true } };
    const { unmount } = render(<BakCard meta={m} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} />);
    expect(screen.getByTestId('partner-badge').textContent).toBe('JEBI Partner');
    expect(screen.getByTestId('dojang-badge')).toBeTruthy();
    unmount();
    render(<BakCard meta={meta} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} />);
    expect(screen.queryByTestId('partner-badge')).toBeNull();
  });

  it('a partner without DOJANG shows the partner badge and no unverified-creator warning', () => {
    const m = { ...meta, creator: { ...meta.creator, partner: true, dojang: { verified: false, source: null } } };
    render(<BakCard meta={m} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} />);
    expect(screen.getByTestId('partner-badge')).toBeTruthy();
    expect(screen.queryByTestId('dojang-badge')).toBeNull();
    expect(screen.queryByTestId('dojang-warning')).toBeNull();
  });

  it('warns on unverified creator in plain language and turns the action into a review outline', () => {
    const m = { ...meta, creator: { ...meta.creator, dojang: { verified: false, source: null } } };
    const onExecute = vi.fn();
    const { container } = render(<BakCard meta={m} state={{ phase: 'idle' }} onExecute={onExecute} onRetry={() => {}} />);
    expect(screen.getByTestId('dojang-warning').textContent).toBe('Unverified creator. Review before you sign.');
    fireEvent.change(screen.getByLabelText('Amount (ETH)'), { target: { value: '0.5' } });
    expect(screen.queryByTestId('dojang-badge')).toBeNull();
    expect(container.querySelector('.jebi-bak')!.getAttribute('data-lamp')).toBe('off');
    const btn = screen.getByRole('button', { name: /^Review, then run/ });
    expect(btn.className).toContain('jebi-bak__button--review');
    fireEvent.click(btn);
    expect(onExecute).toHaveBeenCalledTimes(1);
  });

  it('a closed-list input is a picker: first option preselected, the pick goes to the call', () => {
    const NXM = '0x3A0d0B799B36aD548C806a27230E17a76489ea00';
    const SOUL = '0x902912b64888f0a479a81976D07d2C51467ea10C';
    const m = { ...meta, label: 'Swap', links: { calls: [{ href: '/api/calls/x?curve={curve}&amount={amount}', label: 'Swap', parameters: [
      { name: 'curve', label: 'Token', required: true, options: [{ value: NXM, label: 'NEXIUM (NXM) · 0x3A0d…ea00' }, { value: SOUL, label: 'Soul (SOUL) · 0x9029…a10C' }] },
      { name: 'amount', label: 'Amount (WETH)', required: true },
    ] }] } };
    const onExecute = vi.fn();
    render(<BakCard meta={m} state={{ phase: 'idle' }} onExecute={onExecute} onRetry={() => {}} />);
    const select = screen.getByTestId('bak-select') as HTMLSelectElement;
    expect(select.value).toBe(NXM);
    expect([...select.options].map((o) => o.textContent)).toEqual(['NEXIUM (NXM) · 0x3A0d…ea00', 'Soul (SOUL) · 0x9029…a10C']);
    fireEvent.change(screen.getByLabelText('Amount (WETH)'), { target: { value: '0.01' } });
    fireEvent.click(screen.getByRole('button', { name: /^Swap/ }));
    expect(onExecute.mock.calls[0][1]).toEqual({ curve: NXM, amount: '0.01' });
    fireEvent.change(select, { target: { value: SOUL } });
    fireEvent.click(screen.getByRole('button', { name: /^Swap/ }));
    expect(onExecute.mock.calls[1][1]).toEqual({ curve: SOUL, amount: '0.01' });
  });

  it('picks the picture from the call type and shows kind and amount', () => {
    const { container } = render(
      <BakCard meta={meta} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} variant="full" pictureBase="/img/cards/" />,
    );
    const pic = container.querySelector('.jebi-bak__ph') as HTMLImageElement;
    expect(pic.getAttribute('src')).toBe('/img/cards/tip.jpg');
    expect(screen.getByText('Tip')).toBeTruthy();
    // No amount yet: a plain "Enter an amount ↑" prompt, no "Any amount" capsule that reads like a field.
    expect(screen.getByRole('button', { name: 'Enter an amount above' })).toBeTruthy();
    expect(screen.queryByTestId('bak-cost')).toBeNull();
    fireEvent.change(screen.getByLabelText('Amount (ETH)'), { target: { value: '0.01' } });
    expect(screen.getByTestId('bak-cost').textContent).toBe('0.01 ETH');
    expect(container.querySelector('.jebi-bak')!.getAttribute('data-lamp')).toBe('lit');
  });

  it('names the transaction and the points in the pending and success states', () => {
    const hash = '0x8f2c00000000000000000000000000000000000000000000000000000000a41e';
    const { rerender } = render(<BakCard meta={meta} state={{ phase: 'pending', txHash: hash }} onExecute={() => {}} onRetry={() => {}} />);
    expect(screen.getByTestId('bak-pending').querySelector('a')!.href).toContain(`/tx/${hash}`);
    rerender(<BakCard meta={meta} state={{ phase: 'success', txHash: hash }} onExecute={() => {}} onRetry={() => {}} points={10} />);
    const row = screen.getByTestId('bak-success');
    expect(row.textContent).toContain('Executed');
    expect(row.textContent).toContain('0x8f2c…a41e');
    expect(row.textContent).toContain('+10 MOI');
  });

  it('collects input values into onExecute', () => {
    const onExecute = vi.fn();
    render(<BakCard meta={meta} state={{ phase: 'idle' }} onExecute={onExecute} onRetry={() => {}} />);
    fireEvent.change(screen.getByLabelText('Amount (ETH)'), { target: { value: '0.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send (0.5 ETH)' }));
    expect(onExecute).toHaveBeenCalledWith(meta.links.calls[0], { amount: '0.5' });
  });

  it('shows preconfirmation as pending and gates rewards and continuation on the confirmed state', () => {
    const txHash = '0xabc';
    const props = { meta, onExecute: vi.fn(), onRetry: vi.fn(), onNext: vi.fn(), points: 10 };
    const { rerender } = render(<BakCard {...props} state={{ phase: 'pending', txHash, preconfirmed: true }} />);
    expect(screen.getByTestId('bak-pending').textContent).toContain('Preconfirmed');
    expect(screen.queryByTestId('bak-success')).toBeNull();
    expect(screen.queryByTestId('bak-next')).toBeNull();
    rerender(<BakCard {...props} state={{ phase: 'success', txHash, blockConfirmed: true, hasNext: true }} />);
    expect(screen.getByText('Block confirmed')).toBeTruthy();
    expect(screen.getByTestId('bak-success').textContent).toContain('+10 MOI');
    expect(screen.getByTestId('bak-next')).toBeTruthy();
  });

  it('disables the button and shows Executing… while executing', () => {
    render(<BakCard meta={meta} state={{ phase: 'executing' }} onExecute={() => {}} onRetry={() => {}} />);
    const btn = screen.getByRole('button', { name: /Executing/i }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
  });

  it('shows explorer link on success', () => {
    render(<BakCard meta={meta} state={{ phase: 'success', txHash: '0xabc' }} onExecute={() => {}} onRetry={() => {}} />);
    const a = screen.getByRole('link', { name: /view on explorer/i }) as HTMLAnchorElement;
    expect(a.href).toContain('sepolia-explorer.giwa.io/tx/0xabc');
  });

  it('offers no Continue button when the flow has no next stage', () => {
    render(<BakCard meta={meta} state={{ phase: 'success', txHash: '0xabc' }} onExecute={() => {}} onRetry={() => {}} />);
    expect(screen.getByText('Executed')).toBeTruthy();
    expect(screen.queryByTestId('bak-next')).toBeNull();
  });

  it('offers Continue and a stage headline when another stage follows', () => {
    const onNext = vi.fn();
    render(
      <BakCard
        meta={meta}
        state={{ phase: 'success', txHash: '0xabc', hasNext: true }}
        onExecute={() => {}}
        onRetry={() => {}}
        onNext={onNext}
      />,
    );
    expect(screen.getByText('Step done')).toBeTruthy();
    expect(screen.queryByText('Executed')).toBeNull();
    const link = screen.getByRole('link', { name: /view on explorer/i }) as HTMLAnchorElement;
    expect(link.href).toContain('sepolia-explorer.giwa.io/tx/0xabc');
    fireEvent.click(screen.getByTestId('bak-next'));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('shows error message and calls onRetry from Retry button', () => {
    const onRetry = vi.fn();
    render(<BakCard meta={meta} state={{ phase: 'error', message: 'Insufficient funds' }} onExecute={() => {}} onRetry={onRetry} />);
    expect(screen.getByText('Insufficient funds')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('renders stats as one line with labels and values when stats is provided', () => {
    const stats = [
      { label: 'JEBI Points', value: '1,234' },
      { label: 'On-chain Score', value: '78/100' },
      { label: 'JEBI Calls', value: '42' },
    ];
    render(
      <BakCard meta={meta} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} stats={stats} />,
    );
    const row = screen.getByTestId('bak-stats');
    expect(row).toBeTruthy();
    expect(screen.getByText('JEBI Points')).toBeTruthy();
    expect(screen.getByText('1,234')).toBeTruthy();
    expect(screen.getByText('On-chain Score')).toBeTruthy();
    expect(screen.getByText('78/100')).toBeTruthy();
    expect(screen.getByText('JEBI Calls')).toBeTruthy();
    expect(screen.getByText('42')).toBeTruthy();
  });

  it('does not render bak-stats when stats is omitted', () => {
    render(<BakCard meta={meta} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} />);
    expect(screen.queryByTestId('bak-stats')).toBeNull();
  });

  it('does not render bak-stats when stats is empty', () => {
    render(
      <BakCard meta={meta} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} stats={[]} />,
    );
    expect(screen.queryByTestId('bak-stats')).toBeNull();
  });

  describe('additive site props', () => {
    const stages = [
      { index: 0, total: 2, blockId: 'giwa.bridge.deposit-eth', blockName: 'Bridge', projectName: 'GIWA', projectVerified: true, chainId: 11155111, label: 'Bridge ETH', routed: false },
      { index: 1, total: 2, blockId: 'jebi.nft.mint', blockName: 'Mint', projectName: 'JEBI', projectVerified: true, chainId: 91342, label: 'Mint NFT', routed: true },
    ];
    const chainMeta = {
      ...meta, stages, stage: 0, chainId: 11155111,
      trust: { dojang: meta.creator.dojang, blocksVerified: true },
      commission: { bps: 100, router: '0x3842B4065D9aE77EC5A79Cd6A0B9437165BeE947' as const },
    };

    it('renders none of the new sections by default', () => {
      render(<BakCard meta={chainMeta} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} />);
      expect(screen.queryByTestId('bak-stages')).toBeNull();
      expect(screen.queryByTestId('bak-trust')).toBeNull();
      expect(screen.queryByTestId('bak-commission')).toBeNull();
    });

    it('shows stage progress, trust chip and commission line when asked', () => {
      render(
        <BakCard meta={chainMeta} state={{ phase: 'success', txHash: '0xabc', hasNext: true }} onExecute={() => {}} onRetry={() => {}} showStages showTrust showCommission />,
      );
      const items = screen.getByTestId('bak-stages').querySelectorAll('li');
      expect(items).toHaveLength(2);
      expect(items[0].getAttribute('data-status')).toBe('done');
      expect(items[1].getAttribute('data-status')).toBe('upcoming');
      expect(screen.getByText(/Ethereum Sepolia/)).toBeTruthy();
      expect(screen.getByTestId('bak-blocks-verified').textContent).toBe('All 2 blocks verified');
      expect(screen.getByTestId('bak-commission').textContent).toContain('1%');
    });

    it('hides the commission line when the step runs sponsored', () => {
      const { unmount } = render(
        <BakCard meta={chainMeta} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} showCommission amount="Gas free · sponsored" />,
      );
      expect(screen.queryByTestId('bak-commission')).toBeNull();
      expect(screen.getByText('Gas free · sponsored')).toBeTruthy();
      unmount();
      const second = render(<BakCard meta={chainMeta} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} showCommission sponsored />);
      expect(screen.queryByTestId('bak-commission')).toBeNull();
      second.unmount();
      render(<BakCard meta={chainMeta} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} showCommission amount="0.01 ETH" />);
      expect(screen.getByTestId('bak-commission')).toBeTruthy();
    });

    it('a commission on some picks only says so', () => {
      const { commission: _c, ...rest } = chainMeta as typeof chainMeta & { commission?: unknown };
      void _c;
      const some = (inclusive: boolean) => ({ ...rest, commissionOnSome: { bps: 100, router: '0x7E05B723abf92141474b7cF6d54c4447828c6f65' as const, symbol: 'WETH', inclusive } });
      const { unmount } = render(<BakCard meta={some(false)} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} showCommission amount="0.01 WETH" />);
      expect(screen.getByTestId('bak-commission').textContent).toBe('Fee: 1% on some tokens, added on top');
      unmount();
      render(<BakCard meta={some(true)} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} showCommission amount="0.01 WETH" />);
      expect(screen.getByTestId('bak-commission').textContent).toBe('Fee: 1% on some tokens');
    });

    it('marks a step that has not run as a verified block, not as done', () => {
      render(
        <BakCard meta={chainMeta} state={{ phase: 'success', txHash: '0xabc', hasNext: true }} onExecute={() => {}} onRetry={() => {}} showStages />,
      );
      const [done, upcoming] = Array.from(screen.getByTestId('bak-stages').querySelectorAll('.jebi-bak__stage-status'));
      expect(done.textContent).toContain('Done');
      expect(done.querySelector('svg')).toBeTruthy();
      expect(upcoming.textContent).toBe('Verified block');
      expect(upcoming.querySelector('svg')).toBeNull();
    });

    it('Skip bridge sits on the presets row and calls onSkip; absent without onSkip or once running', () => {
      const onSkip = vi.fn();
      const { unmount } = render(<BakCard meta={chainMeta} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} onSkip={onSkip} />);
      const btn = screen.getByTestId('skip-step-button');
      expect(btn.textContent).toMatch(/^Skip (bridge|step)/);
      fireEvent.click(btn);
      expect(onSkip).toHaveBeenCalledTimes(1);
      unmount();
      const second = render(<BakCard meta={chainMeta} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} />);
      expect(screen.queryByTestId('skip-step-button')).toBeNull();
      second.unmount();
      const third = render(<BakCard meta={chainMeta} state={{ phase: 'executing' }} onExecute={() => {}} onRetry={() => {}} onSkip={onSkip} />);
      expect(screen.queryByTestId('skip-step-button')).toBeNull();
      third.unmount();
      // The last step: nothing to skip to.
      render(<BakCard meta={{ ...chainMeta, stage: (chainMeta.stages?.length ?? 1) - 1 }} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} onSkip={onSkip} />);
      expect(screen.queryByTestId('skip-step-button')).toBeNull();
    });

    it('a skipped step reads Skipped, never Done', () => {
      render(
        <BakCard meta={{ ...chainMeta, stage: 1 }} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} showStages skipped={[0]} />,
      );
      const items = screen.getByTestId('bak-stages').querySelectorAll('li');
      expect(items[0].getAttribute('data-status')).toBe('skipped');
      expect(items[0].textContent).toContain('Skipped');
      expect(items[0].textContent).not.toContain('Done');
      expect(items[1].getAttribute('data-status')).toBe('current');
    });

    it('preview disables the button; buttonLabel and notice render', () => {
      render(
        <BakCard meta={meta} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} preview buttonLabel="Connect wallet" notice={<p>Heads up</p>} />,
      );
      const btn = screen.getByRole('button', { name: /^Connect wallet/ }) as HTMLButtonElement;
      expect(btn.disabled).toBe(true);
      expect(screen.getByText('Preview')).toBeTruthy();
      expect(screen.getByText('Heads up')).toBeTruthy();
    });

    it('uses a custom explorer link builder on success', () => {
      render(<BakCard meta={meta} state={{ phase: 'success', txHash: '0xabc' }} onExecute={() => {}} onRetry={() => {}} txUrl={(h) => `https://sepolia.etherscan.io/tx/${h}`} />);
      const a = screen.getByRole('link', { name: /view on explorer/i }) as HTMLAnchorElement;
      expect(a.href).toBe('https://sepolia.etherscan.io/tx/0xabc');
    });
  });

  describe('direction A: progress and one-confirmation batches', () => {
    const stages = [0, 1, 2].map((i) => ({
      index: i, total: 3, blockId: ['quadrix.qduo.faucet', 'quadrix.qduo.create', 'jebi.eth.transfer'][i], blockName: 'b', projectName: 'P',
      projectVerified: true, chainId: 91342, label: ['Get test assets', 'Join qDUO', 'Send a tip'][i], routed: false,
    }));
    const chain = {
      ...meta, label: 'Stage 1/3 — Get test assets', stages, stage: 0, chainId: 91342,
      links: { calls: [{ href: '/api/calls/x?stage=0', label: 'Stage 1/3 — Get test assets' }] },
      trust: { dojang: meta.creator.dojang, blocksVerified: true },
    };
    const batch = {
      stages: [0, 1, 2], walletName: 'OKX Wallet',
      inputs: [
        { stage: 0, label: 'Get test assets', parameters: [] },
        { stage: 2, label: 'Send a tip', parameters: [{ name: 'amount', label: 'Amount (ETH)', required: true }] },
      ],
    };

    it('shows one segment per step with the current one lit, and no stage list outside the detail view', () => {
      render(<BakCard meta={chain} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} />);
      const segs = screen.getByTestId('bak-progress').querySelectorAll('i');
      expect(segs).toHaveLength(3);
      expect([...segs].map((s) => s.hasAttribute('data-on'))).toEqual([true, false, false]);
      expect(screen.queryByTestId('bak-stages')).toBeNull();
      expect(screen.getByTestId('bak-step').textContent).toBe('1 of 3');
      expect(screen.getByRole('button', { name: 'Get test assets (Gas only)' })).toBeTruthy();
    });

    it('a batch asks for every step\'s input up front and runs all steps with one press', () => {
      const onExecute = vi.fn();
      const onExecuteBatch = vi.fn();
      render(<BakCard meta={chain} state={{ phase: 'idle' }} onExecute={onExecute} onRetry={() => {}} batch={batch} onExecuteBatch={onExecuteBatch} />);
      expect(screen.getByTestId('bak-batch-line').textContent).toBe('One confirmation in OKX Wallet');
      expect(screen.getByTestId('bak-batch-inputs').textContent).toContain('Step 3 · Send a tip');
      expect([...screen.getByTestId('bak-progress').querySelectorAll('i')].every((s) => s.hasAttribute('data-on'))).toBe(true);
      fireEvent.change(screen.getByLabelText('Step 3: Amount (ETH)'), { target: { value: '0.01' } });
      fireEvent.click(screen.getByRole('button', { name: 'Run all 3 steps (Any amount)' }));
      expect(onExecuteBatch).toHaveBeenCalledWith({ 0: {}, 2: { amount: '0.01' } });
      expect(onExecute).not.toHaveBeenCalled();
    });

    it('names the batch while it confirms and when it is done', () => {
      const hash = '0x8f2c00000000000000000000000000000000000000000000000000000000a41e';
      const { rerender } = render(<BakCard meta={chain} state={{ phase: 'pending', txHash: hash, steps: 3 }} onExecute={() => {}} onRetry={() => {}} batch={batch} onExecuteBatch={() => {}} />);
      expect(screen.getByRole('button', { name: /3 steps · one confirmation/ })).toBeTruthy();
      expect(screen.getByTestId('bak-pending').querySelector('a')!.href).toContain(hash);
      rerender(<BakCard meta={chain} state={{ phase: 'success', txHash: hash, steps: 3 }} onExecute={() => {}} onRetry={() => {}} showStages points={30} />);
      expect(screen.getByTestId('bak-success').textContent).toContain('3 steps done');
      expect(screen.getByTestId('bak-success').textContent).toContain('+30 MOI');
      expect([...screen.getByTestId('bak-stages').querySelectorAll('li')].map((l) => l.getAttribute('data-status'))).toEqual(['done', 'done', 'done']);
    });

    it('ignores a batch of one step', () => {
      render(<BakCard meta={chain} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} batch={{ stages: [0], inputs: [] }} onExecuteBatch={() => {}} />);
      expect(screen.queryByTestId('bak-batch-line')).toBeNull();
      expect(screen.getByRole('button', { name: /^Get test assets/ })).toBeTruthy();
    });
  });

  describe('amount figure', () => {
    const usdc = '0xC7aA29e2FcB71c6396650F8Cc76dDA20714A5814' as const;
    const earn = {
      ...meta, title: 'Earn with Giwater', label: 'Deposit',
      stages: [{ index: 0, total: 1, blockId: 'giwater.earn.deposit', blockName: 'b', projectName: 'Giwater Finance', projectVerified: true, chainId: 91342, label: 'Deposit', routed: true }],
      stage: 0, chainId: 91342,
      links: { calls: [{ href: '/api/calls/x?amount={amount}', label: 'Deposit', parameters: [{ name: 'amount', label: 'Amount (USDC)', required: true }] }] },
      commission: { bps: 100, router: '0x7E05B723abf92141474b7cF6d54c4447828c6f65' as const, token: usdc, symbol: 'USDC' },
    };
    const balance240 = vi.fn(async () => 240_000_000n);

    it('waits for an amount: the "Enter an amount ↑" prompt, chips; no balance or Max without a wallet reader', () => {
      render(<BakCard meta={earn} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} />);
      const input = screen.getByLabelText('Amount (USDC)') as HTMLInputElement;
      expect(input.getAttribute('inputmode')).toBe('decimal');
      expect(input.placeholder).toBe('0');
      // Blocked only by the missing amount: enabled, so a press can send the runner to the figure.
      const btn = screen.getByRole('button', { name: 'Enter an amount above' }) as HTMLButtonElement;
      expect(btn.disabled).toBe(false);
      expect(screen.queryByTestId('bak-cost')).toBeNull();
      expect([...screen.getByTestId('bak-chips').querySelectorAll('button')].map((b) => b.textContent)).toEqual(['10', '50', '100']);
      expect(screen.queryByTestId('bak-balance')).toBeNull();
    });

    it('a chip fills the amount and shows selected; the pill carries the typed total (the fee is included)', () => {
      const onExecute = vi.fn();
      render(<BakCard meta={earn} state={{ phase: 'idle' }} onExecute={onExecute} onRetry={() => {}} />);
      fireEvent.click(screen.getByRole('button', { name: '50' }));
      expect((screen.getByLabelText('Amount (USDC)') as HTMLInputElement).value).toBe('50');
      expect(screen.getByRole('button', { name: '50' }).getAttribute('aria-pressed')).toBe('true');
      expect(screen.getByRole('button', { name: '10' }).getAttribute('aria-pressed')).toBe('false');
      const btn = screen.getByRole('button', { name: 'Deposit (50 USDC)' }) as HTMLButtonElement;
      expect(btn.disabled).toBe(false);
      fireEvent.click(btn);
      expect(onExecute).toHaveBeenCalledWith(earn.links.calls[0], { amount: '50' });
    });

    it('shows the balance and Max once known; over the balance the pill names the token', async () => {
      render(<BakCard meta={earn} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} getBalance={balance240} />);
      expect((await screen.findByTestId('bak-balance')).textContent).toBe('Balance 240');
      expect(balance240).toHaveBeenCalledWith({ chainId: 91342, token: usdc });
      fireEvent.click(screen.getByRole('button', { name: /^Max/ }));
      // The commission is included in the amount, so Max is the whole balance.
      expect((screen.getByLabelText('Amount (USDC)') as HTMLInputElement).value).toBe('240');
      expect(screen.getByRole('button', { name: /^Deposit \(/ })).toBeTruthy();
      fireEvent.change(screen.getByLabelText('Amount (USDC)'), { target: { value: '240' } });
      expect((screen.getByRole('button', { name: 'Deposit (240 USDC)' }) as HTMLButtonElement).disabled).toBe(false);
      fireEvent.change(screen.getByLabelText('Amount (USDC)'), { target: { value: '240.000001' } });
      const btn = screen.getByRole('button', { name: 'Not enough USDC (240.000001 USDC)' }) as HTMLButtonElement;
      expect(btn.disabled).toBe(true);
      expect(screen.getByTestId('bak-amount').getAttribute('data-tone')).toBe('error');
    });

    it('a typed value that is not a number reads as an error and keeps the pill waiting', () => {
      render(<BakCard meta={earn} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} />);
      fireEvent.change(screen.getByLabelText('Amount (USDC)'), { target: { value: '1.2345678' } });
      expect(screen.getByTestId('bak-amount').getAttribute('data-tone')).toBe('error');
      expect(screen.getByRole('button', { name: /^Enter an amount/ })).toBeTruthy();
      fireEvent.change(screen.getByLabelText('Amount (USDC)'), { target: { value: '2,5' } });
      expect((screen.getByLabelText('Amount (USDC)') as HTMLInputElement).value).toBe('2.5');
    });

    it('without a wallet the pill connects as before', () => {
      const onExecute = vi.fn();
      render(<BakCard meta={earn} state={{ phase: 'idle' }} onExecute={onExecute} onRetry={() => {}} buttonLabel="Connect wallet" />);
      const btn = screen.getByRole('button', { name: /^Connect wallet/ }) as HTMLButtonElement;
      expect(btn.disabled).toBe(false);
      fireEvent.click(btn);
      expect(onExecute).toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: /^Max/ })).toBeNull();
    });

    it('ETH presets for an ETH amount', () => {
      render(<BakCard meta={meta} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} />);
      expect([...screen.getByTestId('bak-chips').querySelectorAll('button')].map((b) => b.textContent)).toEqual(['0.001', '0.005', '0.01']);
    });

    it('a card with no inputs is unchanged: just the pill with its cost, no figure', () => {
      const mint = {
        ...meta, title: 'Mint', label: 'Mint',
        stages: [{ index: 0, total: 1, blockId: 'jebi.nft.mint', blockName: 'b', projectName: 'JEBI', projectVerified: true, chainId: 91342, label: 'Mint', routed: true }],
        stage: 0, links: { calls: [{ href: '/api/calls/x', label: 'Mint' }] },
        commission: { bps: 100, router: '0x7E05B723abf92141474b7cF6d54c4447828c6f65' as const },
      };
      const { container } = render(<BakCard meta={mint} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} getBalance={balance240} />);
      expect(container.querySelector('.jebi-bak__inputs')).toBeNull();
      expect(container.querySelector('.jebi-bak--amount')).toBeNull();
      const btn = screen.getByRole('button', { name: 'Mint (Gas only)' }) as HTMLButtonElement;
      expect(btn.disabled).toBe(false);
      expect(btn.className).toBe('jebi-bak__button');
    });

    it('a price in dKRW is on the pill, not "Gas only"', () => {
      const crew = {
        ...meta, title: 'Crew', label: 'Check in',
        stages: [{ index: 0, total: 1, blockId: 'jebi.crew.check-in', blockName: 'b', projectName: 'JEBI', projectVerified: true, chainId: 91342, label: 'Check in', routed: false }],
        stage: 0, links: { calls: [{ href: '/api/calls/x', label: 'Check in' }] },
      };
      render(<BakCard meta={crew} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} />);
      expect(screen.getByRole('button', { name: 'Check in (10,000 dKRW)' })).toBeTruthy();
    });

    it('pressing the blocked button focuses the amount (text selected), pulses its row, and never runs the call', () => {
      const onExecute = vi.fn();
      render(<BakCard meta={earn} state={{ phase: 'idle' }} onExecute={onExecute} onRetry={() => {}} />);
      const input = screen.getByLabelText('Amount (USDC)') as HTMLInputElement;
      fireEvent.change(input, { target: { value: 'abc' } }); // invalid counts as missing
      input.blur();
      fireEvent.click(screen.getByRole('button', { name: 'Enter an amount above' }));
      expect(onExecute).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(input);
      expect([input.selectionStart, input.selectionEnd]).toEqual([0, 3]);
      expect(screen.getByTestId('bak-amount').getAttribute('data-pulse')).toBe('a');
      fireEvent.click(screen.getByRole('button', { name: 'Enter an amount above' }));
      expect(screen.getByTestId('bak-amount').getAttribute('data-pulse')).toBe('b'); // restarts the pulse
      expect(onExecute).not.toHaveBeenCalled();
    });

    it('"Not enough" stays a disabled state', async () => {
      render(<BakCard meta={earn} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} getBalance={balance240} />);
      await screen.findByTestId('bak-balance');
      fireEvent.change(screen.getByLabelText('Amount (USDC)'), { target: { value: '500' } });
      expect((screen.getByRole('button', { name: /^Not enough USDC/ }) as HTMLButtonElement).disabled).toBe(true);
    });

    it('a click anywhere on the amount row (not a chip) focuses the figure', () => {
      render(<BakCard meta={earn} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} />);
      const input = screen.getByLabelText('Amount (USDC)') as HTMLInputElement;
      fireEvent.click(screen.getByTestId('bak-chips'));
      expect(document.activeElement).toBe(input);
      expect(screen.getByTestId('bak-amount').hasAttribute('data-empty')).toBe(true);
      fireEvent.click(screen.getByRole('button', { name: '10' }));
      expect(input.value).toBe('10');
      expect(screen.getByTestId('bak-amount').hasAttribute('data-empty')).toBe(false);
    });

    it('puts the fee at the end of the presets row, or of the block line when there are no presets', () => {
      const { container, unmount } = render(<BakCard meta={{ ...meta, commission: { bps: 100, router: earn.commission.router } }} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} showCommission />);
      expect(screen.getByTestId('bak-commission').parentElement!.className).toBe('jebi-bak__chiprow');
      expect(container.querySelectorAll('[data-testid="bak-commission"]').length).toBe(1);
      unmount();
      const noAmount = { ...meta, links: { calls: [{ href: '/api/calls/x', label: 'Mint' }] }, commission: { bps: 100, router: earn.commission.router } };
      render(<BakCard meta={noAmount} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} showCommission />);
      expect(screen.getByTestId('bak-commission').parentElement!.className).toBe('jebi-bak__metaline');
    });

    it('shows the fee in one short line: included in a typed amount, on top of a fixed price', () => {
      const { unmount } = render(<BakCard meta={{ ...earn, commission: { ...earn.commission, inclusive: true } }} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} showCommission />);
      expect(screen.getByTestId('bak-commission').textContent).toBe('Fee: 1%');
      unmount();
      const eth = render(<BakCard meta={{ ...meta, commission: { bps: 100, router: earn.commission.router } }} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} showCommission />);
      expect(screen.getByTestId('bak-commission').textContent).toBe('Fee: 1%');
      eth.unmount();
      render(<BakCard meta={{ ...earn, commission: { ...earn.commission, inclusive: false } }} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} showCommission />);
      expect(screen.getByTestId('bak-commission').textContent).toBe('Fee: 1%, added on top');
    });

    describe('a batch plan that arrives or goes away while idle (chain call 2 of 3)', () => {
      const wrap = {
        ...meta, title: 'Bridge to GIWA and buy', label: 'Stage 2/3 — Wrap ETH',
        stages: [
          { index: 0, total: 3, blockId: 'giwa.bridge.deposit-eth', blockName: 'Bridge', projectName: 'GIWA', projectVerified: true, chainId: 11155111, label: 'Bridge ETH', routed: false },
          { index: 1, total: 3, blockId: 'giwa.weth.wrap', blockName: 'Wrap', projectName: 'GIWA', projectVerified: true, chainId: 91342, label: 'Wrap ETH', routed: false },
          { index: 2, total: 3, blockId: 'ammora.curve.buy', blockName: 'Buy', projectName: 'Ammora', projectVerified: true, chainId: 91342, label: 'Buy', routed: true },
        ],
        stage: 1, chainId: 91342,
        links: { calls: [{ href: '/api/calls/x?stage=1&amount={amount}', label: 'Stage 2/3 — Wrap ETH', parameters: [{ name: 'amount', label: 'Amount (ETH)', required: true }] }] },
      };
      const plan = {
        stages: [1, 2],
        inputs: [
          { stage: 1, label: 'Wrap ETH', parameters: [{ name: 'amount', label: 'Amount (ETH)', required: true }] },
          { stage: 2, label: 'Buy', parameters: [{ name: 'amount', label: 'Amount (WETH)', required: true }] },
        ],
      };
      const amountInput = () => screen.getAllByRole('textbox')[0] as HTMLInputElement;

      it('a plan that arrives after typing keeps the typed value and the same field (no swap mid-typing)', () => {
        const onExecute = vi.fn();
        const { rerender } = render(<BakCard meta={wrap} state={{ phase: 'idle' }} onExecute={onExecute} onRetry={() => {}} />);
        const before = amountInput();
        fireEvent.change(before, { target: { value: '0.0' } });
        rerender(<BakCard meta={{ ...wrap }} state={{ phase: 'idle' }} onExecute={onExecute} onRetry={() => {}} batch={plan} onExecuteBatch={() => {}} />);
        expect(amountInput()).toBe(before); // same DOM node: focus and caret survive
        expect(amountInput().value).toBe('0.0');
        fireEvent.change(amountInput(), { target: { value: '0.001' } });
        expect(screen.queryByTestId('bak-batch-inputs')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: /^Wrap ETH/ }));
        expect(onExecute).toHaveBeenCalledWith(wrap.links.calls[0], { amount: '0.001' });
      });

      it('a plan withdrawn after typing in it carries the current step\'s value back to the single form', () => {
        const onExecute = vi.fn();
        const { rerender } = render(<BakCard meta={wrap} state={{ phase: 'idle' }} onExecute={onExecute} onRetry={() => {}} batch={plan} onExecuteBatch={() => {}} />);
        expect(screen.getByTestId('bak-batch-inputs')).toBeTruthy();
        fireEvent.change(screen.getByLabelText('Step 2: Amount (ETH)'), { target: { value: '0.002' } });
        rerender(<BakCard meta={wrap} state={{ phase: 'idle' }} onExecute={onExecute} onRetry={() => {}} />);
        expect(amountInput().value).toBe('0.002');
        fireEvent.click(screen.getByRole('button', { name: /^Wrap ETH/ }));
        expect(onExecute).toHaveBeenCalledWith(wrap.links.calls[0], { amount: '0.002' });
      });

      it('in a batch, the blocked button focuses the first amount still missing', () => {
        const onExecuteBatch = vi.fn();
        render(<BakCard meta={wrap} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} batch={plan} onExecuteBatch={onExecuteBatch} />);
        fireEvent.change(screen.getByLabelText('Step 2: Amount (ETH)'), { target: { value: '0.001' } });
        fireEvent.click(screen.getByRole('button', { name: 'Enter an amount above' }));
        expect(document.activeElement).toBe(screen.getByLabelText('Step 3: Amount (WETH)'));
        expect(onExecuteBatch).not.toHaveBeenCalled();
      });

      it('a plan that arrives before anything is typed still offers one confirmation', () => {
        const { rerender } = render(<BakCard meta={wrap} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} />);
        rerender(<BakCard meta={wrap} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} batch={plan} onExecuteBatch={() => {}} />);
        expect(screen.getByTestId('bak-batch-inputs')).toBeTruthy();
      });
    });

    it('a non-amount input keeps a box with its label above', () => {
      const name = { ...meta, links: { calls: [{ href: '/x?name={name}', label: 'Claim', parameters: [{ name: 'name', label: 'Your name', required: true }] }] } };
      const { container } = render(<BakCard meta={name} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} />);
      expect(container.querySelector('.jebi-bak__field-label')!.textContent).toBe('Your name');
      expect(screen.getByLabelText('Your name').className).toBe('jebi-bak__input');
      expect(screen.queryByTestId('bak-amount')).toBeNull();
    });
  });

  describe('text input rules (pattern, length)', () => {
    const nameParam = {
      name: 'name', label: 'Your name (a-z, 0-9, -)', required: true,
      pattern: '[a-z0-9-]{3,32}', minLength: 3, maxLength: 32,
      hint: 'Use lowercase letters, numbers and hyphens, 3–32 characters.',
    };
    const upname = { ...meta, label: 'Register your UP name', links: { calls: [{ href: '/x?name={name}', label: 'Register your UP name', parameters: [nameParam] }] } };
    const HINT = 'Use lowercase letters, numbers and hyphens, 3–32 characters.';

    it('lowercases what is typed, flags a character it cannot take, and blocks the call with a clear label', () => {
      const onExecute = vi.fn();
      render(<BakCard meta={upname} state={{ phase: 'idle' }} onExecute={onExecute} onRetry={() => {}} />);
      const input = screen.getByLabelText('Your name (a-z, 0-9, -)') as HTMLInputElement;
      expect(input.getAttribute('aria-invalid')).toBeNull();
      expect(screen.queryByTestId('bak-field-error')).toBeNull();
      fireEvent.change(input, { target: { value: 'JEBI_MASTER' } });
      // Capitals become lowercase; the underscore is kept, never silently replaced.
      expect(input.value).toBe('jebi_master');
      expect(input.getAttribute('aria-invalid')).toBe('true');
      const err = screen.getByTestId('bak-field-error');
      expect(err.textContent).toBe(HINT);
      expect(input.getAttribute('aria-describedby')).toBe(err.id);
      const btn = screen.getByRole('button', { name: 'Check your name above' });
      expect(btn.textContent).toContain('Check your name');
      input.blur();
      fireEvent.click(btn);
      expect(onExecute).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(input);
      expect(err.parentElement!.getAttribute('data-pulse')).toBe('a');
    });

    it('a valid value clears the error and runs the call with it', () => {
      const onExecute = vi.fn();
      render(<BakCard meta={upname} state={{ phase: 'idle' }} onExecute={onExecute} onRetry={() => {}} />);
      const input = screen.getByLabelText('Your name (a-z, 0-9, -)') as HTMLInputElement;
      fireEvent.change(input, { target: { value: 'ab' } });
      expect(screen.getByTestId('bak-field-error').textContent).toBe(HINT); // too short
      fireEvent.change(input, { target: { value: 'Jebi-Master' } });
      expect(input.value).toBe('jebi-master');
      expect(screen.queryByTestId('bak-field-error')).toBeNull();
      expect(input.getAttribute('aria-invalid')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /^Register your UP name/ }));
      expect(onExecute).toHaveBeenCalledWith(upname.links.calls[0], { name: 'jebi-master' });
    });

    it('does not lowercase when the pattern takes capitals, and falls back to the label when the pattern has no words', () => {
      const ticker = { name: 'tag', label: 'Ticker', pattern: 'JB-[A-Z]{2,4}' };
      const m = { ...meta, links: { calls: [{ href: '/x?tag={tag}', label: 'Go', parameters: [ticker] }] } };
      render(<BakCard meta={m} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} />);
      const input = screen.getByLabelText('Ticker') as HTMLInputElement;
      fireEvent.change(input, { target: { value: 'jb-x' } });
      expect(input.value).toBe('jb-x');
      expect(screen.getByTestId('bak-field-error').textContent).toBe("This doesn't match the required format: Ticker.");
      expect(screen.getByRole('button', { name: 'Check ticker above' })).toBeTruthy();
      fireEvent.change(input, { target: { value: 'JB-XY' } });
      expect(screen.queryByTestId('bak-field-error')).toBeNull();
    });

    it('a byte limit (Pabal Race horse name) counts UTF-8 bytes, so a Korean character takes 3', () => {
      const horse = { name: 'name', label: 'Horse name (up to 20 bytes)', required: true, minLength: 1, maxLength: 20, maxBytes: 20 };
      const m = { ...meta, links: { calls: [{ href: '/x?name={name}', label: 'Enter race', parameters: [horse] }] } };
      const onExecute = vi.fn();
      render(<BakCard meta={m} state={{ phase: 'idle' }} onExecute={onExecute} onRetry={() => {}} />);
      const input = screen.getByLabelText('Horse name (up to 20 bytes)') as HTMLInputElement;
      fireEvent.change(input, { target: { value: '파발마의질주다' } }); // 7 characters, 21 bytes
      expect(screen.getByTestId('bak-field-error').textContent)
        .toBe('This is 21 bytes. Use up to 20 bytes: a Latin letter, number or space is 1 byte, a Korean character 3.');
      fireEvent.change(input, { target: { value: '파발마의질주' } }); // 18 bytes
      expect(screen.queryByTestId('bak-field-error')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /^Enter race/ }));
      expect(onExecute).toHaveBeenCalledWith(m.links.calls[0], { name: '파발마의질주' });
    });

    it('an input without rules is not checked (older servers)', () => {
      const m = { ...meta, links: { calls: [{ href: '/x?name={name}', label: 'Claim', parameters: [{ name: 'name', label: 'Your name', required: true }] }] } };
      const onExecute = vi.fn();
      render(<BakCard meta={m} state={{ phase: 'idle' }} onExecute={onExecute} onRetry={() => {}} />);
      fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'JEBI_MASTER' } });
      expect(screen.queryByTestId('bak-field-error')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /^Claim/ }));
      expect(onExecute).toHaveBeenCalledWith(m.links.calls[0], { name: 'JEBI_MASTER' });
    });

    it('without a wallet the error shows but the button still connects', () => {
      const onExecute = vi.fn();
      render(<BakCard meta={upname} state={{ phase: 'idle' }} onExecute={onExecute} onRetry={() => {}} buttonLabel="Connect wallet" />);
      fireEvent.change(screen.getByLabelText('Your name (a-z, 0-9, -)'), { target: { value: 'a_b' } });
      expect(screen.getByTestId('bak-field-error').textContent).toBe(HINT);
      fireEvent.click(screen.getByRole('button', { name: /^Connect wallet/ }));
      expect(onExecute).toHaveBeenCalled();
    });

    it('in a batch, fields keyed by step are checked and the blocked button focuses the bad one', () => {
      const stages = [0, 1].map((i) => ({
        index: i, total: 2, blockId: ['giwa.dojang.verify', 'giwa.upname.register'][i], blockName: 'b', projectName: 'GIWA',
        projectVerified: true, chainId: 91342, label: ['Get verified', 'Register name'][i], routed: false,
      }));
      const chain = {
        ...meta, label: 'Stage 1/2 — Get verified', stages, stage: 0, chainId: 91342,
        links: { calls: [{ href: '/api/calls/x?stage=0', label: 'Stage 1/2 — Get verified' }] },
        trust: { dojang: meta.creator.dojang, blocksVerified: true },
      };
      const batch = { stages: [0, 1], inputs: [{ stage: 0, label: 'Get verified', parameters: [] }, { stage: 1, label: 'Register name', parameters: [nameParam] }] };
      const onExecuteBatch = vi.fn();
      render(<BakCard meta={chain} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} batch={batch} onExecuteBatch={onExecuteBatch} />);
      const input = screen.getByLabelText('Step 2: Your name (a-z, 0-9, -)') as HTMLInputElement;
      fireEvent.change(input, { target: { value: 'JEBI MASTER' } });
      expect(input.value).toBe('jebi master');
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(screen.getByTestId('bak-field-error').textContent).toBe(HINT);
      input.blur();
      fireEvent.click(screen.getByRole('button', { name: 'Check your name above' }));
      expect(document.activeElement).toBe(input);
      expect(onExecuteBatch).not.toHaveBeenCalled();
      fireEvent.change(input, { target: { value: 'jebi-master' } });
      fireEvent.click(screen.getByRole('button', { name: /^Run all 2 steps/ }));
      expect(onExecuteBatch).toHaveBeenCalledWith({ 0: {}, 1: { name: 'jebi-master' } });
    });

    it('shows the server\'s plain-words refusal on the card', () => {
      render(<BakCard meta={upname} state={{ phase: 'error', message: 'Your name: use lowercase letters, numbers and hyphens, 3–32 characters.' }} onExecute={() => {}} onRetry={() => {}} />);
      expect(screen.getByRole('alert').textContent).toBe('Your name: use lowercase letters, numbers and hyphens, 3–32 characters.');
    });
  });
});
