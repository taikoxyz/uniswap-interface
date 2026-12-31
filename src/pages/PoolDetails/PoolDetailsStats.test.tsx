import { TAIKO_MAINNET_CHAIN_ID } from 'config/chains'
import fetchMock from 'jest-fetch-mock'
import { render, screen } from 'test-utils/render'

import { PoolDetailsStats } from './PoolDetailsStats'

const POOL_ADDRESS = '0x77852ca7a18a67efc8c1b22da4ea13159fbbb5dc'
const POOL = {
  totalValueLockedUSD: '6472.63',
  totalValueLockedToken0: '3543.79',
  totalValueLockedToken1: '1.48',
  volumeUSD: '24320820.73', // since launch
  feeTier: '3000',
}

function hourData(hoursAgo: number, volumeUSD: string) {
  const periodStartUnix = (Math.floor(Date.now() / 3_600_000) - hoursAgo) * 3600
  return {
    __typename: 'PoolHourData',
    id: `${POOL_ADDRESS}-${periodStartUnix}`,
    periodStartUnix,
    volumeUSD,
  }
}

function mockSubgraph(poolHourDatas: ReturnType<typeof hourData>[]) {
  fetchMock.mockResponse(JSON.stringify({ data: { poolDayDatas: [], poolHourDatas } }))
}

beforeEach(() => {
  fetchMock.enableMocks()
  // CRA resets all mocks between tests, including the internal ones of jest-fetch-mock.
  fetchMock.resetMocks()
})
afterEach(() => fetchMock.disableMocks())

it('shows the volume, fees and APR of the last 24 hours', async () => {
  mockSubgraph([hourData(0, '1000'), hourData(24, '600'), hourData(25, '800')])
  render(<PoolDetailsStats poolData={POOL} poolAddress={POOL_ADDRESS} chainId={TAIKO_MAINNET_CHAIN_ID} />)

  expect(await screen.findByText('$1.60K')).toBeInTheDocument()
  expect(screen.getByText('↑ 100.00%')).toBeInTheDocument()
  expect(screen.getByText('$4.80')).toBeInTheDocument()
  expect(screen.getByText('27.07%')).toBeInTheDocument()
})

it('shows no volume when the pool had no swaps in the last 24 hours', async () => {
  mockSubgraph([hourData(30, '800')])
  render(
    <PoolDetailsStats
      poolData={POOL}
      poolAddress="0xdf2de6b0622fa3d5d6c0e0920661f18432bdc8eb"
      chainId={TAIKO_MAINNET_CHAIN_ID}
    />
  )

  expect(await screen.findAllByText('$0.00')).toHaveLength(2)
  expect(screen.getByText('0.00%')).toBeInTheDocument()
})
