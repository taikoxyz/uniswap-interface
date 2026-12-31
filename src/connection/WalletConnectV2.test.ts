import { EthereumProvider } from '@walletconnect/ethereum-provider'
import { initializeConnector } from '@web3-react/core'
import { TAIKO_MAINNET_CHAIN_ID } from 'config/chains'
import EventEmitter from 'events'

import { WalletConnectV2 } from './WalletConnectV2'

const TAIKO = `eip155:${TAIKO_MAINNET_CHAIN_ID}`
const ETHEREUM = 'eip155:1'
const ADDRESS = '0x000000000000000000000000000000000000dEaD'
const ADD_TAIKO = {
  chainId: TAIKO_MAINNET_CHAIN_ID,
  chainName: 'Taiko',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 as const },
  rpcUrls: ['https://rpc.mainnet.taiko.xyz'],
}

const mockStorage = new Map<string, unknown>()
// The relay client is the last step before the wallet. Everything above it is the real WalletConnect SDK.
const mockRelay = Object.assign(new EventEmitter(), {
  connect: jest.fn(),
  request: jest.fn(),
  pairing: { getAll: () => [] },
  session: new Map(),
  core: {
    storage: {
      getItem: async (key: string) => mockStorage.get(key),
      setItem: async (key: string, value: unknown) => void mockStorage.set(key, value),
    },
  },
})
jest.mock('@walletconnect/sign-client', () => ({ __esModule: true, default: { init: async () => mockRelay } }))
jest.unmock('@web3-react/core')
// Use the CommonJS build directly, as jest does not support its exports.
jest.mock('multiformats/basics', () => jest.requireActual('multiformats/cjs/src/basics.js'))

function createConnector() {
  const [connector, , store] = initializeConnector<WalletConnectV2>(
    (actions) => new WalletConnectV2({ actions, defaultChainId: TAIKO_MAINNET_CHAIN_ID, qrcode: false })
  )
  return { connector, store }
}

async function connectToWalletWith(...chains: string[]) {
  const session = {
    topic: 'topic',
    namespaces: {
      eip155: { chains, accounts: chains.map((chain) => `${chain}:${ADDRESS}`), methods: [], events: [] },
    },
  }
  mockRelay.connect.mockResolvedValue({ approval: async () => session })
  const { connector, store } = createConnector()
  await connector.activate()
  return { connector, store, session }
}

beforeEach(() => {
  mockRelay.removeAllListeners()
  mockStorage.clear()
})

it('offers Taiko without requiring it', async () => {
  await connectToWalletWith(TAIKO)

  const { requiredNamespaces, optionalNamespaces } = mockRelay.connect.mock.lastCall[0]
  expect(requiredNamespaces ?? {}).toEqual({})
  expect(optionalNamespaces.eip155.chains[0]).toBe(TAIKO)
  expect(optionalNamespaces.eip155.events).toEqual(['chainChanged', 'accountsChanged'])
})

it('does not require Taiko after an unanswered request that did', async () => {
  const previousVersion = await EthereumProvider.init({
    projectId: 'test',
    chains: [TAIKO_MAINNET_CHAIN_ID],
    showQrModal: false,
  })
  const requested = new Promise<void>((resolve) => {
    mockRelay.connect.mockImplementationOnce(() => {
      resolve()
      return new Promise(() => undefined)
    })
  })
  previousVersion.connect()
  await requested

  await connectToWalletWith(ETHEREUM)

  expect(mockRelay.connect.mock.lastCall[0].requiredNamespaces ?? {}).toEqual({})
})

it('sends transactions to the wallet', async () => {
  const { connector } = await connectToWalletWith(TAIKO)

  await connector.provider?.request({ method: 'eth_sendTransaction', params: [] })

  expect(mockRelay.request).toHaveBeenCalledWith(
    expect.objectContaining({ chainId: TAIKO, request: { method: 'eth_sendTransaction', params: [] } })
  )
})

it('uses Taiko when the wallet has it, also after a reload', async () => {
  const { store, session } = await connectToWalletWith(ETHEREUM, TAIKO)
  expect(store.getState()).toMatchObject({ chainId: TAIKO_MAINNET_CHAIN_ID, accounts: [ADDRESS] })

  mockRelay.session = Object.assign(new Map([['topic', session]]), { length: 1, keys: ['topic'] })
  const reloaded = createConnector()
  await reloaded.connector.connectEagerly()
  mockRelay.session = new Map()

  expect(reloaded.store.getState()).toMatchObject({ chainId: TAIKO_MAINNET_CHAIN_ID, accounts: [ADDRESS] })
})

it('connects to a wallet without Taiko on a chain that the wallet has', async () => {
  const { store } = await connectToWalletWith(ETHEREUM)

  expect(store.getState()).toMatchObject({ chainId: 1, accounts: [ADDRESS], activating: false })
})

it('asks a wallet without Taiko to add it when switching', async () => {
  const { connector } = await connectToWalletWith(ETHEREUM)

  await connector.activate(ADD_TAIKO)

  expect(mockRelay.request).toHaveBeenCalledTimes(1)
  expect(mockRelay.request).toHaveBeenCalledWith(
    expect.objectContaining({
      chainId: ETHEREUM,
      request: { method: 'wallet_addEthereumChain', params: [{ ...ADD_TAIKO, chainId: '0x28c58' }] },
    })
  )
})

it('uses Taiko after the wallet adds it, even if the wallet does not announce a switch', async () => {
  const { connector, store } = await connectToWalletWith(ETHEREUM)
  mockRelay.request.mockImplementation(async () => {
    const chains = [ETHEREUM, TAIKO]
    const accounts = chains.map((chain) => `${chain}:${ADDRESS}`)
    mockRelay.emit('session_update', {
      topic: 'topic',
      params: { namespaces: { eip155: { chains, accounts, methods: [], events: [] } } },
    })
    return null
  })

  await connector.activate(ADD_TAIKO)

  expect(store.getState()).toMatchObject({ chainId: TAIKO_MAINNET_CHAIN_ID, accounts: [ADDRESS] })
})

it('switches to Taiko without a wallet request when the wallet has it', async () => {
  const { connector, store } = await connectToWalletWith(ETHEREUM, TAIKO)
  mockRelay.emit('session_event', {
    params: { chainId: ETHEREUM, event: { name: 'chainChanged', data: '0x1' } },
  })
  expect(store.getState().chainId).toBe(1)

  await connector.activate(ADD_TAIKO)

  expect(store.getState().chainId).toBe(TAIKO_MAINNET_CHAIN_ID)
  expect(mockRelay.request).not.toHaveBeenCalled()
})
