package com.acme.billing;

import org.springframework.stereotype.Service;

@Service
public class BillingModule {

    @Entity
    @Table(name = "LINE_ITEM")
    public static class LineItem {
        private Long id;
    }

    @RestController
    @RequestMapping("/api/inner")
    public static class InnerController {
        @PostMapping("/ping")
        public void ping() {}

        class Deeper {
            @Entity
            class Audit {}
        }
    }

    public interface Hooks {
        @Procedure(procedureName = "refresh_totals")
        void refresh();
    }
}
