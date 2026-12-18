import { isAuthError, unwrap } from './errors'
import { createQueryClient } from './queryClient'

describe('isAuthError', () => {
  test('HTTP 401 from PostgREST', () => {
    expect(isAuthError({ status: 401, message: 'JWT expired' })).toBe(true)
  })

  test('PostgREST JWT error codes', () => {
    expect(isAuthError({ code: 'PGRST301', message: 'bad jwt' })).toBe(true)
    expect(isAuthError({ code: 'PGRST303', message: 'JWT expired' })).toBe(true)
  })

  test('edge function 401 (status on the response context)', () => {
    expect(isAuthError({ context: { status: 401 } })).toBe(true)
  })

  test('other errors are not auth errors', () => {
    expect(isAuthError({ status: 500, code: '42501' })).toBe(false)
    expect(isAuthError(new Error('boom'))).toBe(false)
    expect(isAuthError(null)).toBe(false)
  })
})

test('a query that fails with 401 calls onAuthError once, without retries', async () => {
  const onAuthError = vi.fn()
  const client = createQueryClient({ onAuthError })
  const queryFn = vi
    .fn()
    .mockRejectedValue({ status: 401, message: 'JWT expired' })
  await client.fetchQuery({ queryKey: ['x'], queryFn }).catch(() => {})
  expect(onAuthError).toHaveBeenCalledTimes(1)
  expect(queryFn).toHaveBeenCalledTimes(1)
})

test('a query that fails with another error does not sign out', async () => {
  const onAuthError = vi.fn()
  const client = createQueryClient({ onAuthError })
  await client
    .fetchQuery({
      queryKey: ['y'],
      queryFn: () => Promise.reject(new Error('boom')),
      retry: false,
    })
    .catch(() => {})
  expect(onAuthError).not.toHaveBeenCalled()
})

test('a mutation that fails with 401 calls onAuthError', async () => {
  const onAuthError = vi.fn()
  const client = createQueryClient({ onAuthError })
  const mutation = client.getMutationCache().build(client, {
    mutationFn: () => Promise.reject({ code: 'PGRST301' }),
  })
  await mutation.execute(undefined).catch(() => {})
  expect(onAuthError).toHaveBeenCalledTimes(1)
})

test('unwrap returns data, or throws with the HTTP status kept', () => {
  expect(unwrap({ data: [1], error: null, status: 200 })).toEqual([1])
  expect(() =>
    unwrap({
      data: null,
      error: { message: 'JWT expired', code: 'PGRST303' },
      status: 401,
    }),
  ).toThrow(expect.objectContaining({ message: 'JWT expired', status: 401 }))
})
