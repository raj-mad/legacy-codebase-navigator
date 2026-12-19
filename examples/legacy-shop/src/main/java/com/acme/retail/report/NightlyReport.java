package com.acme.retail.report;

import org.springframework.stereotype.Component;

@Component
public class NightlyReport {
    private final ReportDao dao = new ReportDao();

    @Scheduled(cron = "0 0 2 * * *")
    public void run() { dao.build(); }
}
