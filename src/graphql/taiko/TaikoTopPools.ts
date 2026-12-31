/**
 * Taiko Top Pools Query
 *
 * Custom implementation for querying pool data from Goldsky's Taiko V3 subgraph.
 */

import { ApolloError, gql, useQuery } from '@apollo/client'
import { useMemo } from 'react'

import { getClient } from '../thegraph/apollo'
import { getTokenClientForChain } from './apollo'

/**
 * Volume and fees come from the token subgraph, because the pool subgraph has corrupted values.
 * TODO: Read them from the pool subgraph again when https://github.com/taikoxyz/uniswap-interface/issues/65 is fixed.
 */
const TAIKO_VOLUME_QUERY = gql`
  query TaikoVolume {
    factories(first: 1) {
      id
      totalVolumeUSD
      totalFeesUSD
    }
    pools(first: 1000) {
      id
      volumeUSD
      feesUSD
    }
  }
`

function useTaikoVolume(chainId: number) {
  return useQuery<{
    factories: Array<{ totalVolumeUSD: string; totalFeesUSD: string }>
    pools: Array<{ id: string; volumeUSD: string; feesUSD: string }>
  }>(TAIKO_VOLUME_QUERY, {
    client: getTokenClientForChain(chainId),
    pollInterval: 60000,
  })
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
  const volume = useTaikoVolume(chainId)

  // Normalize pools for display
  const normalizedPools = useMemo(() => {
    if (!data?.pools || !volume.data?.pools) return undefined

    const volumeByPool = new Map(volume.data.pools.map((pool) => [pool.id, pool]))

    return data.pools.map((pool): NormalizedTaikoPool => {
      const tvlUSD = parseFloat(pool.totalValueLockedUSD)
      const volumeUSD = parseFloat(volumeByPool.get(pool.id)?.volumeUSD ?? '0')
      const feesUSD = parseFloat(volumeByPool.get(pool.id)?.feesUSD ?? '0')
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
  }, [data, volume.data])

  return {
    pools: normalizedPools,
    loadingPools: loading || volume.loading,
    error: error ?? volume.error,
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
  }>(TAIKO_PROTOCOL_STATS_QUERY, {
    client,
    pollInterval: 60000,
  })
  const volume = useTaikoVolume(chainId)

  const stats = useMemo(() => {
    const factory = data?.factories?.[0]
    const factoryVolume = volume.data?.factories?.[0]
    if (!factory || !factoryVolume) return undefined

    return {
      totalVolumeUSD: parseFloat(factoryVolume.totalVolumeUSD),
      totalValueLockedUSD: parseFloat(factory.totalValueLockedUSD),
      totalFeesUSD: parseFloat(factoryVolume.totalFeesUSD),
      txCount: parseInt(factory.txCount),
      poolCount: parseInt(factory.poolCount),
    }
  }, [data, volume.data])

  return {
    stats,
    loading: loading || volume.loading,
    error: error ?? volume.error,
  }
}
