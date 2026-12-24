import "../index.css";
import { mount } from "../mount";
import { ComparisonPage } from "./ComparisonPage";

/** MPA entry for /comparison — one static HTML page, no router (see gen-check-pages.ts). */
mount(<ComparisonPage />);
