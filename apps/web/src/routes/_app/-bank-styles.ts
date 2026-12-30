import abgleichStyles from "../../styles/bank-abgleich.css?url";
import bankStyles from "../../styles/bank.css?url";
import kontoStyles from "../../styles/bankkonto.css?url";

export const BANK_STYLES = [bankStyles, abgleichStyles, kontoStyles].map((href) => ({ rel: "stylesheet", href }));
