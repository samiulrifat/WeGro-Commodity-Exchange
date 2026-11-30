import { PeopleNames } from './people-names';

describe('PeopleNames', () => {
  const find = jest.fn((q: { where: { userId: { value: string[] } } }) =>
    Promise.resolve(
      q.where.userId.value.map((userId) => ({
        userId,
        fullNameEnc: `enc-${userId}`,
      })),
    ),
  );
  const names = new PeopleNames(
    {
      openName: (r: { fullNameEnc: string }) =>
        r.fullNameEnc.replace('enc-', 'Name '),
    } as never,
    { find } as never,
  );

  it('opens each name once, in one query for the whole page', async () => {
    const got = await names.names(['a', 'b', 'a']);
    expect(find).toHaveBeenCalledTimes(1);
    expect(find.mock.calls[0][0].where.userId.value).toEqual(['a', 'b']);
    expect([...got]).toEqual([
      ['a', 'Name a'],
      ['b', 'Name b'],
    ]);
  });

  it('asks nothing for nobody', async () => {
    find.mockClear();
    expect((await names.names([])).size).toBe(0);
    expect(find).not.toHaveBeenCalled();
  });
});
