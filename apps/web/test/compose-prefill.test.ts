import { describe, it, expect } from 'vitest';
import { readComposePrefill } from '../src/app/compose/prefill';

const read = (qs: string, stages: string[][] = []) => readComposePrefill(new URLSearchParams(qs), stages);

describe('compose link prefill', () => {
  it('reads title, description, a preset picture and stage creator values', () => {
    const p = read(
      `blocks=jebi.eth.transfer,jebi.eas.stamp&title=${encodeURIComponent('Send JEBI a tip')}&description=${encodeURIComponent(' A small ETH tip. ')}`
      + '&picture=tip&s1.recipient=0x18c9bC617aE03be5D877e49598c1485AE28EaC18&s2.eventId=jebi-visit',
      [['recipient'], ['eventId']],
    );
    expect(p).toEqual({
      title: 'Send JEBI a tip', description: 'A small ETH tip.', picture: 'tip',
      stageParams: { 0: { recipient: '0x18c9bC617aE03be5D877e49598c1485AE28EaC18' }, 1: { eventId: 'jebi-visit' } },
    });
  });

  it('drops anything malformed: too long, control characters, unknown picture, other params or stages', () => {
    const p = read(
      `title=${'x'.repeat(81)}&description=a%07b&picture=https://evil.test/x.jpg&s1.nope=1&s3.eventId=x&s1.eventId=${'y'.repeat(257)}`,
      [['eventId']],
    );
    expect(p).toEqual({ title: '', description: '', picture: null, stageParams: {} });
  });
});
