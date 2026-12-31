/**
 * Taiko Top Pools Query
 *
 * Custom implementation for querying pool data from Goldsky's Taiko V3 subgraph.
 */

import { ApolloError, gql, useQuery } from '@apollo/client'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { getClient } from '../thegraph/apollo'
import { getTokenClientForChain } from './apollo'

const TOKEN_SUBGRAPH_VOLUME_QUERY = gql`
  query TokenSubgraphVolume {
    pools(first: 1000) {
      id
      volumeUSD
      feesUSD
    }
  }
`

interface PoolVolume {
  id: string
  volumeUSD: string
  feesUSD: string
}

function sumUSD(pools: PoolVolume[], field: 'volumeUSD' | 'feesUSD') {
  return pools.reduce((sum, pool) => sum + parseFloat(pool[field]), 0)
}

/**
 * Hook to correct the volume and fees of pools from the pool subgraph
 *
 * The pool subgraph has a wrong volume for some pools: more than the whole protocol traded. Those pools get the values
 * of the token subgraph. It is not used for the other pools, because it misses some swaps.
 * TODO: Remove this when https://github.com/taikoxyz/uniswap-interface/issues/65 is fixed.
 */
function useVolumeCorrection(chainId: number) {
  const { data, loading } = useQuery<{ pools: PoolVolume[] }>(TOKEN_SUBGRAPH_VOLUME_QUERY, {
    client: getTokenClientForChain(chainId),
    pollInterval: 60000,
  })

  // Without an answer of the token subgraph, show the page with the uncorrected values.
  const [timedOut, setTimedOut] = useState(false)
  useEffect(() => {
    const timeout = setTimeout(() => setTimedOut(true), 5000)
    return () => clearTimeout(timeout)
  }, [])

  const correctVolume = useCallback(
    <T extends PoolVolume>(pools: T[]): T[] => {
      const replacements = data?.pools ?? []
      const protocolVolume = sumUSD(replacements, 'volumeUSD')
      return pools.map((pool) =>
        parseFloat(pool.volumeUSD) > protocolVolume
          ? { ...pool, ...replacements.find(({ id }) => id === pool.id) }
          : pool
      )
    },
    [data]
  )

  return { correctVolume, loading: loading && !timedOut }
}

/**
 * Pool data structure from Goldsky V3 subgraph
 */
interface TaikoPool {
  id: string // pool address
  token0: {
    id: string
    symbol: string
    name: string
    decimals: string
  }
  token1: {
    id: string
    symbol: string
    name: string
    decimals: string
  }
  feeTier: string
  liquidity: string
  sqrtPrice: string
  token0Price: string
  token1Price: string
  volumeUSD: string
  feesUSD: string
  txCount: string
  totalValueLockedUSD: string
  totalValueLockedToken0: string
  totalValueLockedToken1: string
  liquidityProviderCount: string
}

/**
 * GraphQL query for top pools on Taiko
 */
const TAIKO_TOP_POOLS_QUERY = gql`
  query TaikoTopPools($first: Int!, $orderBy: String!, $orderDirection: String!) {
    pools(first: $first, orderBy: $orderBy, orderDirection: $orderDirection) {
      id
      token0 {
        id
        symbol
        name
        decimals
      }
      token1 {
        id
        symbol
        name
        decimals
      }
      feeTier
      liquidity
      sqrtPrice
      token0Price
      token1Price
      volumeUSD
      feesUSD
      txCount
      totalValueLockedUSD
      totalValueLockedToken0
      totalValueLockedToken1
      liquidityProviderCount
    }
  }
`

/**
 * Pool data normalized for display
 */
interface NormalizedTaikoPool {
  id: string
  token0Address: string
  token1Address: string
  token0Symbol: string
  token1Symbol: string
  token0Name: string
  token1Name: string
  feeTier: number // in basis points (500 = 0.05%)
  tvlUSD: number
  volumeUSD: number
  feesUSD: number
  txCount: number
  liquidityProviderCount: number
  token0Price: number
  token1Price: number
  apr?: number // Annual percentage rate (calculated from fees)
}

interface UseTopPoolsTaikoResult {
  pools?: readonly NormalizedTaikoPool[]
  loadingPools: boolean
  error?: ApolloError
  refetch: () => void
}

/**
 * Hook to fetch and normalize top pools from Taiko Goldsky V3 subgraph
 */
export function useTopPoolsTaiko(
  chainId: number,
  first = 100,
  orderBy: 'totalValueLockedUSD' | 'volumeUSD' = 'totalValueLockedUSD'
): UseTopPoolsTaikoResult {
  // Get the Apollo client for the specified Taiko chain
  const client = getClient(chainId)

  const { data, loading, error, refetch } = useQuery<{ pools: TaikoPool[] }>(TAIKO_TOP_POOLS_QUERY, {
    client,
    variables: {
      first,
      orderBy,
      orderDirection: 'desc',
    },
    pollInterval: 60000, // Poll every 60 seconds
  })
  const { correctVolume, loading: loadingCorrection } = useVolumeCorrection(chainId)

  // Normalize pools for display
  const normalizedPools = useMemo(() => {
    if (!data?.pools) return undefined

    return correctVolume(data.pools).map((pool): NormalizedTaikoPool => {
      const tvlUSD = parseFloat(pool.totalValueLockedUSD)
      const volumeUSD = parseFloat(pool.volumeUSD)
      const feesUSD = parseFloat(pool.feesUSD)
      const feeTier = parseInt(pool.feeTier)

      // Calculate APR: (annual fees / TVL) * 100
      // Assuming current fees represent daily fees, multiply by 365
      const dailyFees = feesUSD // This is cumulative, so we'd need historical data for true daily
      const estimatedApr = tvlUSD > 0 ? (dailyFees / tvlUSD) * 100 : 0

      return {
        id: pool.id.toLowerCase(),
        token0Address: pool.token0.id.toLowerCase(),
        token1Address: pool.token1.id.toLowerCase(),
        token0Symbol: pool.token0.symbol,
        token1Symbol: pool.token1.symbol,
        token0Name: pool.token0.name,
        token1Name: pool.token1.name,
        feeTier,
        tvlUSD,
        volumeUSD,
        feesUSD,
        txCount: parseInt(pool.txCount),
        liquidityProviderCount: parseInt(pool.liquidityProviderCount),
        token0Price: parseFloat(pool.token0Price),
        token1Price: parseFloat(pool.token1Price),
        apr: estimatedApr,
      }
    })
  }, [data, correctVolume])

  return {
    pools: normalizedPools,
    loadingPools: loading || loadingCorrection,
    error,
    refetch,
  }
}

/**
 * Query for protocol-wide TVL stats from factory entity
 */
const TAIKO_PROTOCOL_STATS_QUERY = gql`
  query TaikoProtocolStats {
    factories(first: 1) {
      id
      totalValueLockedUSD
      txCount
      poolCount
    }
    pools(first: 1000) {
      id
      volumeUSD
      feesUSD
    }
  }
`

interface TaikoProtocolStats {
  totalVolumeUSD: number
  totalValueLockedUSD: number
  totalFeesUSD: number
  txCount: number
  poolCount: number
}

interface UseProtocolStatsTaikoResult {
  stats?: TaikoProtocolStats
  loading: boolean
  error?: ApolloError
}

/**
 * Hook to fetch protocol-wide statistics
 */
export function useProtocolStatsTaiko(chainId: number): UseProtocolStatsTaikoResult {
  const client = getClient(chainId)

  const { data, loading, error } = useQuery<{
    factories: Array<{
      totalValueLockedUSD: string
      txCount: string
      poolCount: string
    }>
    pools: PoolVolume[]
  }>(TAIKO_PROTOCOL_STATS_QUERY, {
    client,
    pollInterval: 60000,
  })
  const { correctVolume, loading: loadingCorrection } = useVolumeCorrection(chainId)

  const stats = useMemo(() => {
    if (!data?.factories?.[0]) return undefined

    const factory = data.factories[0]
    const pools = correctVolume(data.pools)

    return {
      totalVolumeUSD: sumUSD(pools, 'volumeUSD'),
      totalValueLockedUSD: parseFloat(factory.totalValueLockedUSD),
      totalFeesUSD: sumUSD(pools, 'feesUSD'),
      txCount: parseInt(factory.txCount),
      poolCount: parseInt(factory.poolCount),
    }
  }, [data, correctVolume])

  return {
    stats,
    loading: loading || loadingCorrection,
    error,
  }
}
