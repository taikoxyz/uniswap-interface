import { useWeb3React } from '@web3-react/core'
import { TAIKO_MAINNET_CHAIN_ID } from 'config/chains'
import { getTokenClientForChain } from 'graphql/taiko/apollo'
import { getClient } from 'graphql/thegraph/apollo'
import fetchMock from 'jest-fetch-mock'
import { mocked } from 'test-utils/mocked'
import { render, screen } from 'test-utils/render'

import { PoolsTable } from './PoolsTable'
import { ProtocolStats } from './ProtocolStats'

const USDC_WETH = '0x77852ca7a18a67efc8c1b22da4ea13159fbbb5dc'
const WETH_TAIKO = '0x5dfa952a395cd24df6ee4461b294ef0188a1a52f'
const FACTORY = {
  __typename: 'Factory',
  id: '0xfactory',
  txCount: '240081',
  poolCount: '5',
  totalValueLockedUSD: '116104.3',
}
const POOL = {
  __typename: 'Pool',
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

// The values that the two Taiko Mainnet subgraphs returned on 2026-12-31. The volume of USDC/WETH is wrong in the pool
// subgraph, and the token subgraph misses some swaps of WETH/TAIKO.
const POOL_SUBGRAPH = {
  factories: [{ ...FACTORY, totalVolumeUSD: '2.09e48', totalFeesUSD: '6.28e45' }],
  pools: [
    { ...POOL, id: USDC_WETH, volumeUSD: '2.09e48', feesUSD: '6.28e45', totalValueLockedUSD: '6472.63' },
    { ...POOL, id: WETH_TAIKO, volumeUSD: '16415982.76', feesUSD: '49247.95', totalValueLockedUSD: '2166.57' },
  ],
}
const TOKEN_SUBGRAPH = {
  factories: [{ ...FACTORY, totalVolumeUSD: '40645214.98', totalFeesUSD: '121935.64' }],
  pools: [
    { ...POOL, id: WETH_TAIKO, volumeUSD: '16324394.25', feesUSD: '48973.18', totalValueLockedUSD: '0' },
    { ...POOL, id: USDC_WETH, volumeUSD: '24320820.73', feesUSD: '72962.46', totalValueLockedUSD: '5857.67' },
  ],
}

function mockSubgraphs(tokenSubgraph: string | { status: number } | Promise<string>) {
  fetchMock.mockResponse(async (request) => {
    if (request.url.includes('v3-tokens-taiko')) return tokenSubgraph
    if (request.url.includes('uniswap-v3-taiko')) return JSON.stringify({ data: POOL_SUBGRAPH })
    return { status: 404 }
  })
}

beforeEach(async () => {
  await getClient(TAIKO_MAINNET_CHAIN_ID).clearStore()
  await getTokenClientForChain(TAIKO_MAINNET_CHAIN_ID)?.clearStore()
  fetchMock.enableMocks()
  // CRA resets all mocks between tests, including the internal ones of jest-fetch-mock.
  fetchMock.resetMocks()
  mockSubgraphs(JSON.stringify({ data: TOKEN_SUBGRAPH }))
})
afterEach(() => {
  jest.useRealTimers()
  fetchMock.disableMocks()
})

it('shows the total volume and fees without the wrong values', async () => {
  render(<ProtocolStats />)

  expect(await screen.findByText('$40.74M')).toBeInTheDocument()
  expect(screen.getByText('$122.21K')).toBeInTheDocument()
  expect(screen.getByText('$116.10K')).toBeInTheDocument()
})

it('shows the stats of Taiko when the wallet is on another network', async () => {
  mocked(useWeb3React).mockReturnValue({ chainId: 1 } as ReturnType<typeof useWeb3React>)
  render(<ProtocolStats />)

  expect(await screen.findByText('$116.10K')).toBeInTheDocument()
})

it('replaces only the wrong volume and fees of a pool', async () => {
  render(<PoolsTable />)

  expect(await screen.findByText('$24.32M')).toBeInTheDocument()
  expect(screen.getByText('1127.25%')).toBeInTheDocument()
  expect(screen.getByText('$16.42M')).toBeInTheDocument()
})

it('still shows the pools when the token subgraph is down', async () => {
  mockSubgraphs({ status: 500 })
  render(<PoolsTable />)

  expect(await screen.findByText('$16.42M')).toBeInTheDocument()
  expect(screen.getByText('>$999T')).toBeInTheDocument()
})

it('still shows the pools when the token subgraph does not answer', async () => {
  jest.useFakeTimers()
  mockSubgraphs(new Promise(() => undefined))
  render(<PoolsTable />)

  expect(await screen.findByText('$16.42M', {}, { timeout: 6000 })).toBeInTheDocument()
})
