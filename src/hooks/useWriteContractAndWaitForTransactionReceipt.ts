import { useQuery } from '@tanstack/react-query'
import { useWriteContract } from 'wagmi'
import { apiRequest } from '@/lib/apiClient'

type TxReceipt = { status: 'success' | 'reverted'; transactionHash: string; blockNumber: string }

const RECEIPT_POLL_MS = 2_000

const useWriteContractAndWaitForTransactionReceipt = () => {
  // Signing and sending stay with the user's wallet (wagmi connector). Unchanged.
  const { data: txHash, isPending: isTxSignaturePending, error: txSignatureError, writeContract, variables } = useWriteContract()
  const txChainId = variables?.chainId

  // Only the wait for the receipt changed: the server reads it (GET /api/tx-receipt/<chainId>/<hash>),
  // polled until the transaction is mined.
  const { data: txReceipt, error: txError } = useQuery({
    queryKey: ['tx-receipt', txChainId, txHash],
    queryFn: async () => {
      const { receipt } = await apiRequest<{ receipt: TxReceipt | null }>(`/api/tx-receipt/${txChainId}/${txHash}`)
      return receipt
    },
    enabled: !!txHash && !!txChainId,
    refetchInterval: query => query.state.data ? false : RECEIPT_POLL_MS,
  })
  const isTxPendingConfirmation = !!txHash && !txReceipt && !txError

  const error: (Error & { shortMessage?: string }) | null = txSignatureError || txError

  return { writeContract, isTxSignaturePending, isTxPendingConfirmation, txHash, txReceipt: txReceipt ?? undefined, error }
}

export default useWriteContractAndWaitForTransactionReceipt
