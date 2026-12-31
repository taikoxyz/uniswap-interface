import type { SessionTypes } from '@walletconnect/types'
import { AddEthereumChainParameter } from '@web3-react/types'
import { URI_AVAILABLE, WalletConnect, WalletConnectConstructorArgs } from '@web3-react/walletconnect-v2'
import { sendAnalyticsEvent } from 'analytics'
import { L1_CHAIN_IDS, L2_CHAIN_IDS } from 'constants/chains'
import { Z_INDEX } from 'theme/zIndex'
import { isIOS } from 'utils/userAgent'

import { RPC_URLS } from '../constants/networks'
import { TAIKO_MAINNET_CHAIN_ID } from '../constants/taiko'

// Avoid testing for the best URL by only passing a single URL per chain.
// Otherwise, WC will not initialize until all URLs have been tested (see getBestUrl in web3-react).
const RPC_URLS_WITHOUT_FALLBACKS = Object.entries(RPC_URLS).reduce(
  (map, [chainId, urls]) => ({
    ...map,
    [chainId]: urls[0],
  }),
  {}
)

function toHexChainId(chainId: number) {
  return `0x${chainId.toString(16)}`
}

function getAccounts(session: SessionTypes.Struct) {
  return Object.values(session.namespaces)
    .flatMap(({ accounts }) => accounts)
    .map((account) => {
      const [, chainId, address] = account.split(':')
      return { chainId: Number(chainId), address }
    })
}

export class WalletConnectV2 extends WalletConnect {
  ANALYTICS_EVENT = 'Wallet Connect QR Scan'
  constructor({
    actions,
    defaultChainId,
    qrcode = true,
    onError,
  }: Omit<WalletConnectConstructorArgs, 'options'> & { defaultChainId: number; qrcode?: boolean }) {
    const darkmode = Boolean(window.matchMedia('(prefers-color-scheme: dark)'))
    super({
      actions,
      options: {
        projectId: process.env.REACT_APP_WALLET_CONNECT_PROJECT_ID as string,
        // No chain is required, because a wallet that does not have a required chain may never answer the request.
        optionalChains: [defaultChainId, ...L1_CHAIN_IDS, ...L2_CHAIN_IDS],
        showQrModal: qrcode,
        rpcMap: RPC_URLS_WITHOUT_FALLBACKS,
        // as of 6/16/2023 there are no docs for `optionalMethods`
        // this set of optional methods fixes a bug we encountered where permit2 signatures were never received from the connected wallet
        // source: https://uniswapteam.slack.com/archives/C03R5G8T8BH/p1686858618164089?thread_ts=1686778867.145689&cid=C03R5G8T8BH
        optionalMethods: [
          'eth_sendTransaction',
          'personal_sign',
          'eth_signTypedData',
          'eth_signTypedData_v4',
          'eth_sign',
          'wallet_switchEthereumChain',
          'wallet_addEthereumChain',
        ],
        optionalEvents: ['chainChanged', 'accountsChanged'],
        qrModalOptions: {
          desktopWallets: undefined,
          enableExplorer: true,
          explorerExcludedWalletIds: undefined,
          explorerRecommendedWalletIds: undefined,
          mobileWallets: undefined,
          privacyPolicyUrl: undefined,
          termsOfServiceUrl: undefined,
          themeMode: darkmode ? 'dark' : 'light',
          themeVariables: {
            '--wcm-font-family': '"Inter custom", sans-serif',
            '--wcm-z-index': Z_INDEX.modal.toString(),
          },
          walletImages: undefined,
        },
      },
      onError,
    })
  }

  async activate(chain?: number | AddEthereumChainParameter) {
    sendAnalyticsEvent(this.ANALYTICS_EVENT)

    const provider = await this['isomorphicInitialize']()
    if (provider.session) {
      const desiredChainId = typeof chain === 'object' ? chain.chainId : chain
      const isApproved = () =>
        provider.session && getAccounts(provider.session).some(({ chainId }) => chainId === desiredChainId)
      if (typeof chain === 'object' && !isApproved()) {
        await provider.request({
          method: 'wallet_addEthereumChain',
          params: [{ ...chain, chainId: toHexChainId(chain.chainId) }],
        })
        // Only the wallet can add the chain to the session.
        if (!isApproved()) return
      }
      return super.activate(desiredChainId)
    }

    // The SDK stores the chains that an earlier request required, and would require them again.
    provider.signer.namespaces = undefined
    await super.activate()
    if (!provider.session) return

    // Without required chains, the SDK does not check which chains the wallet approved, and does not store the one in use.
    const accounts = getAccounts(provider.session)
    const { chainId } = accounts.find((account) => account.chainId === provider.chainId) ?? accounts[0]
    await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: toHexChainId(chainId) }] })
    this.actions.update({
      accounts: accounts.filter((account) => account.chainId === chainId).map((account) => account.address),
    })
  }
}

// Custom class for Uniswap Wallet specific functionality
export class UniwalletConnect extends WalletConnectV2 {
  ANALYTICS_EVENT = 'Uniswap Wallet QR Scan'
  static UNI_URI_AVAILABLE = 'uni_uri_available'

  constructor({ actions, onError }: Omit<WalletConnectConstructorArgs, 'options'>) {
    // disables walletconnect's proprietary qr code modal; instead UniwalletModal will listen for events to trigger our custom modal
    super({ actions, defaultChainId: TAIKO_MAINNET_CHAIN_ID, qrcode: false, onError })

    this.events.once(URI_AVAILABLE, () => {
      this.provider?.events.on('disconnect', this.deactivate)
    })

    this.events.on(URI_AVAILABLE, (uri) => {
      if (!uri) return
      // Emits custom wallet connect code, parseable by the Uniswap Wallet
      this.events.emit(UniwalletConnect.UNI_URI_AVAILABLE, `hello_uniwallet:${uri}`)

      // Opens deeplink to Uniswap Wallet if on iOS
      if (isIOS) {
        // Using window.location.href to open the deep link ensures smooth navigation and leverages OS handling for installed apps,
        // avoiding potential popup blockers or inconsistent behavior associated with window.open
        window.location.href = `uniswap://wc?uri=${encodeURIComponent(uri)}`
      }
    })
  }

  deactivate() {
    this.events.emit(URI_AVAILABLE)
    return super.deactivate()
  }
}
