import { useWeb3React } from '@web3-react/core'
import { TAIKO_MAINNET_CHAIN_ID } from 'config/chains'
import fetchMock from 'jest-fetch-mock'
import { mocked } from 'test-utils/mocked'
import { render, screen } from 'test-utils/render'

import { PoolsTable } from './PoolsTable'
import { ProtocolStats } from './ProtocolStats'

const USDC_WETH = '0x77852ca7a18a67efc8c1b22da4ea13159fbbb5dc'
const FACTORY = { __typename: 'Factory', id: '0xfactory', txCount: '240081', poolCount: '5' }
const POOL = {
  __typename: 'Pool',
  id: USDC_WETH,
  token0: { __typename: 'Token', id: '0xusdc', symbol: 'USDC', name: 'USD Coin', decimals: '6' },
  token1: { __typename: 'Token', id: '0xweth', symbol: 'WETH', name: 'Wrapped Ether', decimals: '18' },
  feeTier: '3000',
  liquidity: '1',
  sqrtPrice: '1',
  token0Price: '1970',
  token1Price: '0.0005',
  txCount: '68592',
  totalValueLockedToken0: '3543',
  totalValueLockedToken1: '1.48',
  liquidityProviderCount: '0',
}

// The values that the two Taiko Mainnet subgraphs returned on 2026-12-31.
const POOL_SUBGRAPH = {
  factories: [{ ...FACTORY, totalVolumeUSD: '2.09e48', totalFeesUSD: '6.28e45', totalValueLockedUSD: '116104.3' }],
  pools: [{ ...POOL, volumeUSD: '2.09e48', feesUSD: '6.28e45', totalValueLockedUSD: '6472.63' }],
}
const TOKEN_SUBGRAPH = {
  factories: [{ ...FACTORY, totalVolumeUSD: '81811690.41', totalFeesUSD: '245437.51', totalValueLockedUSD: '2702.67' }],
  pools: [{ ...POOL, volumeUSD: '24320820.73', feesUSD: '72962.46', totalValueLockedUSD: '5857.67' }],
}

beforeEach(() => {
  mocked(useWeb3React).mockReturnValue({ chainId: TAIKO_MAINNET_CHAIN_ID } as ReturnType<typeof useWeb3React>)
  fetchMock.enableMocks()
  // CRA resets all mocks between tests, including the internal ones of jest-fetch-mock.
  fetchMock.resetMocks()
  fetchMock.mockResponse(async (request) =>
    JSON.stringify({ data: request.url.includes('v3-tokens-taiko') ? TOKEN_SUBGRAPH : POOL_SUBGRAPH })
  )
})
afterEach(() => fetchMock.disableMocks())

it('shows the total volume and fees of the token subgraph', async () => {
  render(<ProtocolStats />)

  expect(await screen.findByText('$81.81M')).toBeInTheDocument()
  expect(screen.getByText('$245.44K')).toBeInTheDocument()
  expect(screen.getByText('$116.10K')).toBeInTheDocument()
})

it('shows the volume and fees of each pool from the token subgraph', async () => {
  render(<PoolsTable />)

  expect(await screen.findByText('$24.32M')).toBeInTheDocument()
  expect(screen.getByText('$6.47K')).toBeInTheDocument()
  expect(screen.getByText('1127.25%')).toBeInTheDocument()
})
