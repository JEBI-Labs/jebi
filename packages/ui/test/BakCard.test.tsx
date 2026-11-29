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

  it('picks the picture from the call type and shows kind and amount', () => {
    const { container } = render(
      <BakCard meta={meta} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} variant="full" pictureBase="/img/cards/" />,
    );
    const pic = container.querySelector('.jebi-bak__ph') as HTMLImageElement;
    expect(pic.getAttribute('src')).toBe('/img/cards/tip.jpg');
    expect(screen.getByText('Tip')).toBeTruthy();
    expect(screen.getByTestId('bak-cost').textContent).toBe('Any amount');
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

    it('waits for an amount: muted pill, "+1% fee", chips; no balance or Max without a wallet reader', () => {
      render(<BakCard meta={earn} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} />);
      const input = screen.getByLabelText('Amount (USDC)') as HTMLInputElement;
      expect(input.getAttribute('inputmode')).toBe('decimal');
      expect(input.placeholder).toBe('0');
      const btn = screen.getByRole('button', { name: 'Enter an amount (+1% fee)' }) as HTMLButtonElement;
      expect(btn.disabled).toBe(true);
      expect([...screen.getByTestId('bak-chips').querySelectorAll('button')].map((b) => b.textContent)).toEqual(['10', '50', '100']);
      expect(screen.queryByTestId('bak-balance')).toBeNull();
    });

    it('a chip fills the amount and shows selected; the pill carries the total with the fee', () => {
      const onExecute = vi.fn();
      render(<BakCard meta={earn} state={{ phase: 'idle' }} onExecute={onExecute} onRetry={() => {}} />);
      fireEvent.click(screen.getByRole('button', { name: '50' }));
      expect((screen.getByLabelText('Amount (USDC)') as HTMLInputElement).value).toBe('50');
      expect(screen.getByRole('button', { name: '50' }).getAttribute('aria-pressed')).toBe('true');
      expect(screen.getByRole('button', { name: '10' }).getAttribute('aria-pressed')).toBe('false');
      const btn = screen.getByRole('button', { name: 'Deposit (50.5 USDC)' }) as HTMLButtonElement;
      expect(btn.disabled).toBe(false);
      fireEvent.click(btn);
      expect(onExecute).toHaveBeenCalledWith(earn.links.calls[0], { amount: '50' });
    });

    it('shows the balance and Max once known; over the balance the pill names the token', async () => {
      render(<BakCard meta={earn} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} getBalance={balance240} />);
      expect((await screen.findByTestId('bak-balance')).textContent).toBe('Balance 240');
      expect(balance240).toHaveBeenCalledWith({ chainId: 91342, token: usdc });
      fireEvent.click(screen.getByRole('button', { name: /^Max/ }));
      expect((screen.getByLabelText('Amount (USDC)') as HTMLInputElement).value).toBe('237.6237');
      expect(screen.getByRole('button', { name: /^Deposit \(/ })).toBeTruthy();
      fireEvent.change(screen.getByLabelText('Amount (USDC)'), { target: { value: '240' } });
      const btn = screen.getByRole('button', { name: 'Not enough USDC (242.4 USDC)' }) as HTMLButtonElement;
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

    it('a non-amount input keeps a box with its label above', () => {
      const name = { ...meta, links: { calls: [{ href: '/x?name={name}', label: 'Claim', parameters: [{ name: 'name', label: 'Your name', required: true }] }] } };
      const { container } = render(<BakCard meta={name} state={{ phase: 'idle' }} onExecute={() => {}} onRetry={() => {}} />);
      expect(container.querySelector('.jebi-bak__field-label')!.textContent).toBe('Your name');
      expect(screen.getByLabelText('Your name').className).toBe('jebi-bak__input');
      expect(screen.queryByTestId('bak-amount')).toBeNull();
    });
  });
});
