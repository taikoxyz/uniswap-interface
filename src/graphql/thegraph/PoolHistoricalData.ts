import { useQuery } from '@apollo/client'
import { ChainId } from '@uniswap/sdk-core'
import { isTaikoChain } from 'config/chains/taiko'
import gql from 'graphql-tag'
import { useMemo } from 'react'

import { getPoolClientForChain as getTaikoPoolClient } from '../taiko/apollo'
import { chainToApolloClient } from './apollo'

const POOL_HISTORICAL_DATA_QUERY = gql`
  query PoolHistoricalData($poolId: ID!, $date: Int!, $hoursSince: Int!) {
    poolDayDatas(first: 1, where: { pool: $poolId, date: $date }, orderBy: date, orderDirection: desc) {
      date
      tvlUSD
    }
    poolHourDatas(first: 100, where: { pool: $poolId, periodStartUnix_gte: $hoursSince }) {
      periodStartUnix
      volumeUSD
    }
  }
`

interface PoolHistoricalDataQuery {
  poolDayDatas: { date: number; tvlUSD: string }[]
  poolHourDatas: { periodStartUnix: number; volumeUSD: string }[]
}

const HOUR = 3600
const DAY = 24 * HOUR

function sumVolume(hours: PoolHistoricalDataQuery['poolHourDatas']) {
  return hours.reduce((sum, hour) => sum + parseFloat(hour.volumeUSD), 0)
}

/**
 * Hook to fetch yesterday's TVL (UTC) of a pool, and its volume in the last 24 hours and in the 24 hours before
 *
 * The data is per hour. The last 24 hours include the whole hour in which they start, so that no swap is missed.
 */
export function usePoolHistoricalData(poolAddress: string, chainId?: ChainId) {
  const { yesterday, currentHour } = useMemo(() => {
    const now = Math.floor(Date.now() / 1000)
    return { yesterday: Math.floor(now / DAY) * DAY - DAY, currentHour: Math.floor(now / HOUR) * HOUR }
  }, [])

  // Use Taiko-specific Apollo client for Taiko chains, otherwise use standard client
  const isTaiko = chainId && isTaikoChain(chainId)
  const apolloClient = isTaiko ? getTaikoPoolClient(chainId) : chainToApolloClient[chainId || ChainId.MAINNET]

  const { data, loading, error } = useQuery<PoolHistoricalDataQuery>(POOL_HISTORICAL_DATA_QUERY, {
    variables: {
      poolId: poolAddress.toLowerCase(),
      date: yesterday,
      hoursSince: currentHour - 2 * DAY,
    },
    client: apolloClient,
    skip: !poolAddress || !chainId,
  })

  return useMemo(() => {
    const isLast24H = ({ periodStartUnix }: { periodStartUnix: number }) => periodStartUnix >= currentHour - DAY
    return {
      data: data && {
        tvlUSD: data.poolDayDatas[0]?.tvlUSD,
        volumeUSD24H: sumVolume(data.poolHourDatas.filter(isLast24H)),
        previousVolumeUSD24H: sumVolume(data.poolHourDatas.filter((hour) => !isLast24H(hour))),
      },
      loading,
      error,
    }
  }, [data, loading, error, currentHour])
}
