import { describe, expect, it, vi } from 'vitest';
import dayjs from '@/utils/dayjs.js';
import { WorldStateService } from './world-state.service.js';

/** 만료 판정이 틀리면 API를 매번 때리거나 낡은 응답을 계속 돌려준다 */
describe('WorldStateService 캐시', () => {
  const build = (expiresAt: ReturnType<typeof dayjs> | null | undefined) => {
    const request = vi.fn().mockResolvedValue({ id: 'fresh' });
    const save = vi.fn().mockResolvedValue(undefined);
    const cacheRepository = {
      findOneBy: vi
        .fn()
        .mockResolvedValue(
          expiresAt === undefined
            ? null
            : { key: 'world-state-sortie', cache: { id: 'cached' }, expiresAt },
        ),
      create: vi.fn((value: object) => ({ ...value })),
      save,
    };
    const service = new WorldStateService(
      { request } as never,
      cacheRepository as never,
    );
    return { service, request, save };
  };

  it('만료 전이면 API를 부르지 않는다', async () => {
    const { service, request } = build(dayjs().add(30, 'second'));

    await expect(service.sortie()).resolves.toEqual({ id: 'cached' });
    expect(request).not.toHaveBeenCalled();
  });

  it('만료됐으면 다시 받아 저장한다', async () => {
    const { service, request, save } = build(dayjs().subtract(1, 'second'));

    await expect(service.sortie()).resolves.toEqual({ id: 'fresh' });
    expect(request).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ cache: { id: 'fresh' } }),
    );
  });

  it('캐시 행이 없으면 받아서 새로 만든다', async () => {
    const { service, request, save } = build(undefined);

    await expect(service.sortie()).resolves.toEqual({ id: 'fresh' });
    expect(request).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalled();
  });

  it('빈 캐시에 동시 호출이 겹쳐 unique가 걸려도 응답은 그대로 준다', async () => {
    const { service, save } = build(undefined);
    save.mockRejectedValueOnce({ code: '23505' });

    await expect(service.sortie()).resolves.toEqual({ id: 'fresh' });
  });
});

/** API가 죽으면 지금까지는 에러 카드였다 — 조금 옛날 값이 아무것도 못 보는 것보다 낫다 */
describe('WorldStateService 스테일 폴백', () => {
  const build = (expiresAt: ReturnType<typeof dayjs> | null) => {
    const save = vi.fn().mockResolvedValue(undefined);
    const service = new WorldStateService(
      { request: vi.fn().mockRejectedValue(new Error('502')) } as never,
      {
        findOneBy: vi
          .fn()
          .mockResolvedValue(
            expiresAt && { cache: { id: 'cached' }, expiresAt },
          ),
        create: vi.fn((value: object) => ({ ...value })),
        save,
      } as never,
    );
    return { service, save };
  };

  it('만료 직후면 낡은 값을 내주고 TTL은 밀지 않는다', async () => {
    const { service, save } = build(dayjs().subtract(5, 'minute'));

    await expect(service.sortie()).resolves.toEqual({ id: 'cached' });
    // TTL을 밀면 API가 살아나도 60초를 더 기다린다
    expect(save).not.toHaveBeenCalled();
  });

  it('상한을 넘게 낡았으면 조용히 틀린 값 대신 에러를 올린다', async () => {
    const { service } = build(dayjs().subtract(31, 'minute'));

    await expect(service.sortie()).rejects.toThrow('502');
  });

  it('캐시 자체가 없으면 대체할 것이 없다', async () => {
    const { service } = build(null);

    await expect(service.sortie()).rejects.toThrow('502');
  });
});

describe('WorldStateService 타우 균열', () => {
  it('노드 ID로 온 타우 균열만 이름과 미션 타입을 치환한다', async () => {
    const service = new WorldStateService(
      {
        request: vi.fn().mockResolvedValue([
          { node: 'TauNode156', missionType: 'Convoy_defense', tier: 'Omnia' },
          { node: 'Hydron (Sedna)', missionType: 'Defense', tier: 'Axi' },
        ]),
      } as never,
      {
        findOneBy: vi.fn().mockResolvedValue(null),
        create: vi.fn((value: object) => ({ ...value })),
        save: vi.fn().mockResolvedValue(undefined),
      } as never,
    );

    await expect(service.voidFissures()).resolves.toEqual([
      { node: 'Basalt (Perita)', missionType: 'Convoy', tier: 'Omnia' },
      { node: 'Hydron (Sedna)', missionType: 'Defense', tier: 'Axi' },
    ]);
  });
});

/** get()은 캐시가 있으면 실패를 삼킨다 — ping()은 그걸 우회해서 지금 이 순간의 상태를 알아야 한다 */
describe('WorldStateService ping', () => {
  it('캐시를 거치지 않고 직접 요청한다', async () => {
    const request = vi.fn().mockResolvedValue({});
    const service = new WorldStateService(
      { request } as never,
      { findOneBy: vi.fn() } as never,
    );

    await service.ping();

    expect(request).toHaveBeenCalledTimes(1);
  });

  it('요청이 실패하면 그대로 던진다', async () => {
    const request = vi.fn().mockRejectedValue(new Error('502'));
    const service = new WorldStateService(
      { request } as never,
      { findOneBy: vi.fn() } as never,
    );

    await expect(service.ping()).rejects.toThrow('502');
  });
});
