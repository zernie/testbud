import "../index.css";
import { mount } from "../mount";
import { ReportPage } from "./ReportPage";

/** MPA entry for /report — one static HTML page, no router (see gen-check-pages.ts). */
mount(<ReportPage />);
