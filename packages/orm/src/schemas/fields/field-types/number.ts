import { BaseField } from "../../types";

export interface NumberFieldProps extends BaseField {
    default?: number;
    min?: number;
    max?: number;
}


export interface NumberField extends NumberFieldProps {
    type: "number";
}

export const createNumberField = <const T extends NumberFieldProps>(props: T) => {
    return {
        ...props,
        type: 'number' as const,
    }
}