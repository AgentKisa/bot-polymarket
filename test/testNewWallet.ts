/**
 * Test order with the NEW deposit wallet 0x7b6BF93C...
 */
import { config } from "../src/config";
import { createWalletClient, http, createPublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { polygon } from "viem/chains";

const NEW_DEPOSIT_WALLET = "0x7b6BF93C4765752d9F88294EcD32fB2a5E14db71";

async function main() {
  const sdk = await import("@polymarket/clob-client-v2");
  const { ClobClient: SdkClobClient, SignatureTypeV2, Side, OrderType } = sdk;

  const account = privateKeyToAccount(config.polymarket.privateKey);
  const signer = createWalletClient({
    account,
    chain: polygon,
    transport: http(),
  });

  console.log("EOA:", account.address);
  console.log("NEW Deposit Wallet:", NEW_DEPOSIT_WALLET);

  // Verify it's deployed
  const pub = createPublicClient({ chain: polygon, transport: http() });
  const code = await pub.getCode({
    address: NEW_DEPOSIT_WALLET as `0x${string}`,
  });
  console.log(
    "Contract deployed:",
    !!code && code !== "0x",
    "(code length:",
    code?.length || 0,
    ")",
  );

  // Step 1: Create API key for new deposit wallet
  console.log("\n--- Deriving API key ---");
  const tempClient = new SdkClobClient({
    host: "https://clob.polymarket.com",
    chain: 137,
    signer: signer as any,
    signatureType: sdk.SignatureTypeV2.EOA,
    funderAddress: NEW_DEPOSIT_WALLET,
  });
  const creds = await tempClient.createOrDeriveApiKey();
  console.log("API Key:", creds.key);

  // Step 2: Create trading client
  const client = new SdkClobClient({
    host: "https://clob.polymarket.com",
    chain: 137,
    signer: signer as any,
    creds,
    signatureType: sdk.SignatureTypeV2.EOA,
    funderAddress: NEW_DEPOSIT_WALLET,
  });

  // Step 3: Sync balance
  console.log("\n--- Syncing balance ---");
  try {
    await client.updateBalanceAllowance({
      asset_type: sdk.AssetType.COLLATERAL,
    });
    console.log("Balance synced!");
  } catch (e: any) {
    console.log("Sync warning:", e.message);
  }

  // Step 4: Try to place an order
  console.log("\n--- Placing test order ---");
  const tokenId =
    "14415243958941576531782880017887568727143624796169107891989296747585752501254";

  // Intercept to see what's sent
  const origPost = (client as any).post.bind(client);
  (client as any).post = async (url: string, cfg?: any) => {
    if (url.includes("/order")) {
      console.log("Order headers POLY_ADDRESS:", cfg?.headers?.POLY_ADDRESS);
      if (cfg?.data) {
        const data =
          typeof cfg.data === "string" ? JSON.parse(cfg.data) : cfg.data;
        console.log("Order maker:", data?.order?.maker);
        console.log("Order signer:", data?.order?.signer);
        console.log("Order signatureType:", data?.order?.signatureType);
      }
    }
    return origPost(url, cfg);
  };

  try {
    const result = await client.createAndPostOrder(
      { tokenID: tokenId, price: 0.51, size: 29, side: Side.BUY },
      { tickSize: "0.01", negRisk: false },
      OrderType.GTC,
    );
    console.log("\n🎉 ORDER RESULT:", JSON.stringify(result, null, 2));
  } catch (e: any) {
    console.error("\n❌ FAILED:", e.message);
  }
}

main().catch(console.error);
