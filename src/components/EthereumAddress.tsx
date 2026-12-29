import Link from 'next/link';
import React, { useState } from "react";
import { FaCopy, FaThumbsUp } from 'react-icons/fa';
import styled from 'styled-components';
import { isSolanaAddress } from '@/lib/solana';

const Wrapper = styled.span`
  cursor: pointer;
  color: #e5e7eb;
`

const EthereumAddress = ({ address, enableCopy = false, enableLink = false }) => {
  const [copied, setCopied] = useState(false);

  const shortenAddress = address =>
    address.slice(0, 5) + "..." + address.slice(address.length - 4)

  const handleCopy = () => {
    navigator.clipboard.writeText(address);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Wrapper onClick={handleCopy}>
      <span>{shortenAddress(address)}</span>
      {enableCopy && <button style={{ marginLeft: "8px" }}>
        {copied ? <FaThumbsUp/> : <FaCopy/>}
      </button>}
      {enableLink && <Link target='blank' href={isSolanaAddress(address)
        ? `https://explorer.solana.com/address/${address}`
        : `https://debank.com/profile/${address}`}> ↗</Link>}
    </Wrapper>
  );
};

export default EthereumAddress;
