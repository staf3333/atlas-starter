import * as Crypto from "expo-crypto";
import { challengeFor as challenge, verifierFrom } from "./pkce-core";

export const newVerifier = () => verifierFrom(Crypto.getRandomBytes(32));

export const challengeFor = (verifier: string) =>
  challenge(verifier, async text => new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, new TextEncoder().encode(text))));
